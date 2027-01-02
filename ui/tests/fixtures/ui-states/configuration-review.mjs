/**
 * UI Review Fixtures for the Generic Configurator (`configuration`) view (#1356):
 *   1. `configuration/grouped-cards-provenance-locks` — Attention / Core / Default grouped cards,
 *      ValueProvenance badges, and EditLock strips.
 *   2. `configuration/smart-ref-combobox-large-and-peek` — 1,200-candidate SmartReferenceCombobox
 *      open popover with windowed rendering cap, accurate total count, truncation bar, inline Peek,
 *      and post-capture standalone ReferenceTargetPeek verification.
 *   3. `configuration/structure-editor-searchable-ref` — StructureEditor pending container creation
 *      with unified searchable SmartReferenceCombobox (existing + pending targets & disambiguation).
 */
import {
  makeCapabilities,
  makeField,
  makeIntegrationInspection,
  makeModuleObject,
  makeObject,
  makeProjection,
  makeRefField,
  makeSavePreview,
  makeToolchainDoctorReport,
  makeWorkspace,
} from './helpers.mjs';
import { runConfigurationPeekAfterCapture } from '../../ui-review/configuration-assertions.mjs';

const DEF_CANIF_INIT = '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg';
const DEF_CANIF_TX_PDU = '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg';
const DEF_CANIF_TX_PDU_REF = `${DEF_CANIF_TX_PDU}/CanIfTxPduRef`;
const DEF_ECUC_PDU = '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu';

function makeAutoOpenConfigSession({ theme, language, projection }) {
  return {
    capabilities: makeCapabilities({
      hasWorkspace: true,
      appearance: theme,
      language,
    }),
    workspace: makeWorkspace({ name: 'GenericConfigEcu' }),
    projection,
    integrationInspection: makeIntegrationInspection(),
    toolchainDoctor: makeToolchainDoctorReport(),
    savePreview: makeSavePreview(),
    pendingExternalOpen: {
      kind: 'project',
      paths: ['/workspace/ecu-projects/demo-body-ecu/VehicleBodyEcu.autra'],
    },
  };
}

function buildGenericConfiguratorProjection({ largeCandidateCount = 0 } = {}) {
  const objects = [
    makeModuleObject('CanIf'),
    makeModuleObject('EcuC'),
    makeObject(
      'canif-init',
      'mod-canif',
      '/Configuration/CanIf/CanIfInitCfg',
      'CanIfInitCfg',
      DEF_CANIF_INIT,
    ),
    makeObject(
      'canif-tx-pdu',
      'canif-init',
      '/Configuration/CanIf/CanIfInitCfg/PowertrainTorqueTxPdu',
      'PowertrainTorqueTxPdu',
      DEF_CANIF_TX_PDU,
    ),
    makeObject(
      'ecuc-bus-a',
      'mod-ecuc',
      '/Configuration/EcuC/EcucConfigSet/BusA',
      'BusA',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection',
    ),
    makeObject(
      'ecuc-bus-b',
      'mod-ecuc',
      '/Configuration/EcuC/EcucConfigSet/BusB',
      'BusB',
      '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection',
    ),
    makeObject(
      'gpdu-torque',
      'ecuc-bus-a',
      '/Configuration/EcuC/EcucConfigSet/BusA/PowertrainTorquePdu',
      'PowertrainTorquePdu',
      DEF_ECUC_PDU,
    ),
    makeObject(
      'gpdu-shared-a',
      'ecuc-bus-a',
      '/Configuration/EcuC/EcucConfigSet/BusA/SharedPdu',
      'SharedPdu',
      DEF_ECUC_PDU,
    ),
    makeObject(
      'gpdu-shared-b',
      'ecuc-bus-b',
      '/Configuration/EcuC/EcucConfigSet/BusB/SharedPdu',
      'SharedPdu',
      DEF_ECUC_PDU,
    ),
  ];

  const baseTargets = [
    {
      targetId: 'gpdu-torque',
      path: '/Configuration/EcuC/EcucConfigSet/BusA/PowertrainTorquePdu',
      shortName: 'PowertrainTorquePdu',
      dest: 'ECUC-CONTAINER-VALUE',
      definitionId: DEF_ECUC_PDU,
    },
    {
      targetId: 'gpdu-shared-a',
      path: '/Configuration/EcuC/EcucConfigSet/BusA/SharedPdu',
      shortName: 'SharedPdu',
      dest: 'ECUC-CONTAINER-VALUE',
      definitionId: DEF_ECUC_PDU,
    },
    {
      targetId: 'gpdu-shared-b',
      path: '/Configuration/EcuC/EcucConfigSet/BusB/SharedPdu',
      shortName: 'SharedPdu',
      dest: 'ECUC-CONTAINER-VALUE',
      definitionId: DEF_ECUC_PDU,
    },
  ];

  const allTargets = [...baseTargets];
  for (let i = allTargets.length; i < largeCandidateCount; i += 1) {
    const suffix = String(i + 1).padStart(4, '0');
    allTargets.push({
      targetId: `gpdu-synth-${suffix}`,
      path: `/Configuration/EcuC/EcucConfigSet/BusA/EcucPdu_${suffix}`,
      shortName: `EcucPdu_${suffix}`,
      dest: 'ECUC-CONTAINER-VALUE',
      definitionId: DEF_ECUC_PDU,
    });
  }

  const fields = [
    // Attention group: range error + required missing
    makeField(
      'f-tx-canid',
      'canif-tx-pdu',
      `${DEF_CANIF_TX_PDU}/CanIfTxPduCanId`,
      'integer',
      '2048',
      {
        minimum: '0',
        maximum: '2047',
        provenance: { kind: 'userExplicit' },
      },
    ),
    makeField('f-tx-dlc', 'canif-tx-pdu', `${DEF_CANIF_TX_PDU}/CanIfTxPduDlc`, 'integer', '', {
      lowerMultiplicity: 1,
      upperMultiplicity: 1,
      unit: 'bytes',
      minimum: '0',
      maximum: '64',
      current: { state: 'absent' },
      provenance: { kind: 'unconfirmed' },
    }),
    // Core group: SmartReferenceCombobox + ValueProvenance + EditLock strips
    makeRefField(
      'f-tx-pdu-ref',
      'canif-tx-pdu',
      DEF_CANIF_TX_PDU_REF,
      'gpdu-torque',
      '/Configuration/EcuC/EcucConfigSet/BusA/PowertrainTorquePdu',
      {
        provenance: {
          kind: 'derived',
          sourceKind: 'dbc',
          sourceRef: 'Powertrain.dbc',
        },
      },
    ),
    makeField(
      'f-tx-locked-base',
      'canif-tx-pdu',
      `${DEF_CANIF_TX_PDU}/CanIfTxPduBufferHandle`,
      'integer',
      '12',
      {
        writable: false,
        lock: {
          reason: 'baseLayerImmutable',
          editableHint: 'project/ecuc_overrides.arxml',
        },
        provenance: {
          kind: 'baseInherited',
          layer: 'PlatformBase',
          file: 'base_canif.arxml',
        },
      },
    ),
    makeField(
      'f-tx-idtype',
      'canif-tx-pdu',
      `${DEF_CANIF_TX_PDU}/CanIfTxPduCanIdType`,
      'enumeration',
      'STANDARD_FD_CAN',
      {
        enumeration: ['STANDARD_CAN', 'STANDARD_FD_CAN', 'EXTENDED_CAN', 'EXTENDED_FD_CAN'],
        provenance: {
          kind: 'projectOverride',
          baseValue: { kind: 'enumeration', lexeme: 'STANDARD_CAN' },
        },
      },
    ),
    makeField(
      'f-tx-trunc',
      'canif-tx-pdu',
      `${DEF_CANIF_TX_PDU}/CanIfTxPduTruncation`,
      'boolean',
      'true',
      {
        defaultValue: { kind: 'boolean', lexeme: 'false' },
        provenance: {
          kind: 'variantOverride',
          group: 'PowertrainVariant',
          option: 'EV_High',
          baseValue: { kind: 'boolean', lexeme: 'false' },
        },
      },
    ),
    makeField(
      'f-tx-locked-pub',
      'canif-tx-pdu',
      `${DEF_CANIF_TX_PDU}/CanIfTxPduUserTxConfirmationName`,
      'string',
      'PduR_CanIfTxConfirmation',
      {
        writable: false,
        lock: {
          reason: 'publishedInformation',
          editableHint: null,
        },
        provenance: { kind: 'userExplicit' },
      },
    ),
    // Default group (collapsed by default)
    makeField(
      'f-tx-def-1',
      'canif-tx-pdu',
      `${DEF_CANIF_TX_PDU}/CanIfTxPduPnFilterPdu`,
      'boolean',
      '',
      {
        lowerMultiplicity: 0,
        current: { state: 'absent' },
        defaultValue: { kind: 'boolean', lexeme: 'false' },
        provenance: { kind: 'definitionDefault' },
      },
    ),
    makeField(
      'f-tx-def-2',
      'canif-tx-pdu',
      `${DEF_CANIF_TX_PDU}/CanIfTxPduReadNotifyStatus`,
      'boolean',
      '',
      {
        lowerMultiplicity: 0,
        current: { state: 'absent' },
        defaultValue: { kind: 'boolean', lexeme: 'false' },
        provenance: { kind: 'definitionDefault' },
      },
    ),
    makeField(
      'f-tx-def-3',
      'canif-tx-pdu',
      `${DEF_CANIF_TX_PDU}/CanIfTxPduTriggerTransmit`,
      'boolean',
      '',
      {
        lowerMultiplicity: 0,
        current: { state: 'absent' },
        defaultValue: { kind: 'boolean', lexeme: 'false' },
        provenance: { kind: 'definitionDefault' },
      },
    ),
    // Target object key properties for rich inline / standalone Peek
    makeField('f-gpdu-len', 'gpdu-torque', `${DEF_ECUC_PDU}/PduLength`, 'integer', '64', {
      unit: 'bytes',
      provenance: { kind: 'derived', sourceKind: 'dbc', sourceRef: 'Powertrain.dbc' },
    }),
    makeField(
      'f-gpdu-meta',
      'gpdu-torque',
      `${DEF_ECUC_PDU}/MetaDataType`,
      'enumeration',
      'CAN_ID_32',
      {
        enumeration: ['CAN_ID_32', 'NONE'],
        provenance: { kind: 'userExplicit' },
      },
    ),
    makeField(
      'f-gpdu-trig',
      'gpdu-torque',
      `${DEF_ECUC_PDU}/PduTriggerTransmit`,
      'boolean',
      'false',
      {
        defaultValue: { kind: 'boolean', lexeme: 'false' },
        provenance: { kind: 'definitionDefault' },
      },
    ),
  ];

  const diagnostics = [
    {
      code: 'CANIF_CANID_OUT_OF_RANGE',
      ruleId: 'native.definition.CANIF_CANID_OUT_OF_RANGE',
      scope: 'definition',
      severity: 'error',
      file: '/workspace/ecu-projects/demo-body-ecu/ecuc.arxml',
      sourceId: 'src-ecuc',
      path: '/Configuration/CanIf/CanIfInitCfg/PowertrainTorqueTxPdu',
      objectId: 'canif-tx-pdu',
      fieldId: 'f-tx-canid',
      message: 'Standard CAN ID 2048 exceeds allowed maximum 2047 (0x7FF).',
      remedy:
        'Set CanIfTxPduCanId within 0..2047 or switch CanIfTxPduCanIdType to EXTENDED_FD_CAN.',
    },
  ];

  const references = [
    {
      fieldId: 'f-tx-pdu-ref',
      objectId: 'canif-tx-pdu',
      rawPath: '/Configuration/EcuC/EcucConfigSet/BusA/PowertrainTorquePdu',
      dest: 'ECUC-CONTAINER-VALUE',
      targetId: 'gpdu-torque',
      reason: null,
    },
  ];

  const definitionTemplates = {
    [DEF_ECUC_PDU]: {
      definition: {
        definitionId: DEF_ECUC_PDU,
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
    [DEF_CANIF_TX_PDU]: {
      definition: {
        definitionId: DEF_CANIF_TX_PDU,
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
          definitionId: DEF_CANIF_TX_PDU_REF,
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
          fieldDefinitionId: DEF_CANIF_TX_PDU_REF,
          existingTargets: baseTargets,
          createdTargets: [
            {
              definitionId: DEF_ECUC_PDU,
              dest: 'ECUC-CONTAINER-VALUE',
            },
          ],
        },
      ],
    },
  };

  return makeProjection({
    objects,
    fields,
    references,
    diagnostics,
    referenceTargetsByDefinition: {
      [DEF_CANIF_TX_PDU_REF]: allTargets,
    },
    parentInstanceDefinitions: {
      'canif-init': [DEF_ECUC_PDU, DEF_CANIF_TX_PDU],
    },
    definitionTemplates,
  });
}

async function openConfigurationObject(page, objectShortName) {
  const configNav = page
    .locator('.tool-rail .nav-rail-item')
    .filter({ has: page.locator('svg.lucide-layers') })
    .first();
  await configNav.click();
  await page.waitForSelector('.configuration-document');

  const objectsTab = page.locator('#configuration-view-tab-objects');
  await objectsTab.click();
  await page.waitForSelector('.object-table');

  const rowLink = page
    .locator('.object-table .table-link')
    .filter({ hasText: objectShortName })
    .first();
  await rowLink.click();

  const containerTab = page.locator('#configuration-view-tab-container');
  await containerTab.click();
  await page.waitForSelector(`[data-object-title]`);
}

export function buildConfigurationReviewFixtures() {
  return [
    {
      id: 'configuration/grouped-cards-provenance-locks',
      view: 'configuration',
      state: 'grouped-cards-provenance-locks',
      kind: 'view',
      title:
        'Generic Configurator · Grouped Cards (Attention / Core / Default), Provenance & EditLock',
      fullMatrix: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenConfigSession({
          theme,
          language,
          projection: buildGenericConfiguratorProjection({ largeCandidateCount: 0 }),
        }),
      navigate: async (page) => {
        await openConfigurationObject(page, 'PowertrainTorqueTxPdu');
        await page.waitForSelector('[data-parameter-group="attention"]');
        await page.waitForSelector('[data-parameter-group="core"]');
        await page.waitForSelector('[data-parameter-group="default"]');
        await page.waitForSelector('.param-lock-strip');
      },
    },
    {
      id: 'configuration/smart-ref-combobox-large-and-peek',
      view: 'configuration',
      state: 'smart-ref-combobox-large-and-peek',
      kind: 'view',
      title:
        'Generic Configurator · SmartReferenceCombobox (1,200 Candidates Cap + Inline & Standalone Peek)',
      fullMatrix: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenConfigSession({
          theme,
          language,
          projection: buildGenericConfiguratorProjection({ largeCandidateCount: 1200 }),
        }),
      navigate: async (page) => {
        await openConfigurationObject(page, 'PowertrainTorqueTxPdu');
        const trigger = page
          .locator('button.ref-combo-trigger[data-field-id="f-tx-pdu-ref"]')
          .first();
        await trigger.waitFor({ state: 'visible' });
        await trigger.scrollIntoViewIfNeeded();
        await trigger.click();
        await page.waitForSelector('[data-testid="ref-combo-popover-f-tx-pdu-ref"]');
        await page.waitForSelector('[data-testid="ref-combo-window-bar"]');
        await page.waitForSelector('[data-testid="ref-combo-inline-peek"]');
      },
      afterCapture: (page) =>
        runConfigurationPeekAfterCapture(page, {
          fixtureId: 'configuration/smart-ref-combobox-large-and-peek',
        }),
    },
    {
      id: 'configuration/structure-editor-searchable-ref',
      view: 'configuration',
      state: 'structure-editor-searchable-ref',
      kind: 'view',
      title:
        'Generic Configurator · StructureEditor Unified Searchable Reference Combobox (Existing + Pending)',
      fullMatrix: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenConfigSession({
          theme,
          language,
          projection: buildGenericConfiguratorProjection({ largeCandidateCount: 0 }),
        }),
      navigate: async (page) => {
        await openConfigurationObject(page, 'CanIfInitCfg');

        // Open right-hand Inspector drawer if collapsed
        const rightToggle = page.locator('[data-testid="layout-toggle-right"]');
        if ((await rightToggle.getAttribute('aria-pressed')) !== 'true') {
          await rightToggle.click();
        }
        await page.waitForSelector('.object-inspector');

        // Expand Inspector Actions disclosure containing StructureEditor
        const actionsDisclosure = page.locator('[data-testid="inspector-actions-disclosure"]');
        await actionsDisclosure.waitFor({ state: 'visible' });
        if ((await actionsDisclosure.getAttribute('data-open')) !== 'true') {
          await actionsDisclosure.locator('.disclosure-trigger').first().click();
        }
        await page.waitForSelector('.structure-editor');

        // 1. Add pending EcuC Pdu target and give it a colliding shortName "SharedPdu"
        const createTrigger = page.locator('.structure-editor .select-trigger').first();
        await createTrigger.click();
        await page
          .locator('[role="option"]')
          .filter({ hasText: 'EcucPduCollection/Pdu' })
          .first()
          .click();
        const pduNameInput = page.locator('.structure-editor input[data-creation-id]').first();
        await pduNameInput.waitFor({ state: 'visible' });
        await pduNameInput.fill('SharedPdu');

        // 2. Add pending CanIfTxPduCfg container referencing existing + pending targets
        await createTrigger.click();
        await page.locator('[role="option"]').filter({ hasText: 'CanIfTxPduCfg' }).first().click();
        const txNameInput = page.locator('.structure-editor input[data-creation-id]').nth(1);
        await txNameInput.waitFor({ state: 'visible' });
        await txNameInput.fill('NewTxFrame');

        // 3. Open the unified SmartReferenceCombobox inside StructureEditor
        const structRefTrigger = page.locator('.structure-editor button.ref-combo-trigger').first();
        await structRefTrigger.waitFor({ state: 'visible' });
        await structRefTrigger.scrollIntoViewIfNeeded();
        await structRefTrigger.click();
        await page.waitForSelector('.ref-combo-popover');
        await page.waitForSelector('.ref-combo-popover [cmdk-item][data-pending-target="true"]');
      },
    },
  ];
}
