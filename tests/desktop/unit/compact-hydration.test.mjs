import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  MissingDefinitionTemplatesError,
  resetIpcHydrationCaches,
} from '../../../ui/src/ipc/hydrateProjection.ts';
import { normalizeInvokeReplyValue } from '../support/workbench.mjs';

afterEach(() => {
  resetIpcHydrationCaches();
});

function makeCompactWireProjection({ windowsPaths = false, omittedTemplates = false } = {}) {
  const sourcePath = windowsPaths
    ? '\\\\?\\D:\\Work\\EditingJourney\\config.arxml'
    : '/tmp/EditingJourney/config.arxml';
  const projectPath = windowsPaths
    ? '\\\\?\\D:\\Work\\EditingJourney\\EditingJourney.autra'
    : '/tmp/EditingJourney/EditingJourney.autra';
  return {
    workspaceEpoch: 'epoch-7',
    inputFingerprint: 'inst:12',
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'sha-rules' },
    definitionFingerprint: 'def-fp-desktop-1',
    release: 'R24-11',
    profile: 'default',
    projectPath,
    dirty: false,
    sources: [{ sourceId: 'src-0', path: sourcePath, readonly: false, sha256: 'sha-src' }],
    objects: [],
    fields: [],
    references: [],
    referenceCandidates: [],
    referenceTargetsByDefinition: {},
    instanceDefinitions: [],
    definitionTemplates: omittedTemplates
      ? {}
      : {
          '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal': {
            definition: {
              definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
              description: null,
              elementKind: 'ECUC-PARAM-CONF-CONTAINER-DEF',
              kind: null,
              lowerMultiplicity: 0,
              upperMultiplicity: null,
              unit: null,
              minimum: null,
              maximum: null,
              enumeration: [],
              defaultValue: null,
              defaultOrigin: null,
              referenceDestinations: [],
              writable: true,
              reason: null,
            },
            fields: [],
            children: [],
            referenceOptions: [],
          },
        },
    parentInstanceDefinitions: {},
    extensionDefinitions: [],
    diagnostics: [],
    validation: [],
    capabilities: [],
    acceptedExtensionDefinitions: [],
    compact: {
      kinds: ['AR-PACKAGE', 'ECUC-CONTAINER-VALUE'],
      definitionIds: [
        '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduCanId',
        '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef',
      ],
      reasons: [{ key: 'backend.locked', params: {} }],
      locks: [
        { reason: 'readOnlySourceFile', editableHint: 'Switch file writable' },
        { reason: 'unsafeXmlContext', editableHint: null },
      ],
      fieldDefinitions: [
        {
          d: 1,
          ek: 1,
          k: 'integer',
          lo: 1,
          hi: 1,
          e: [],
          rd: [],
        },
        {
          d: 2,
          ek: 1,
          k: 'reference',
          lo: 0,
          hi: 1,
          e: [],
          rd: [1],
        },
      ],
      objects: [
        { i: 'pkg-root', s: 0, n: 'Root', k: 0 },
        {
          i: 'obj-sig',
          p: 0,
          s: 0,
          n: 'Measurement',
          k: 1,
          d: 0,
          ro: true,
          r: 0,
          lk: 0,
        },
      ],
      fields: [
        {
          i: 'f-can-id',
          o: 1,
          d: 0,
          v: '1105',
          l: {
            kind: 'can-id',
            groupId: 'grp-1',
            operation: 'sync',
            locations: ['/Root/Measurement'],
          },
        },
        {
          i: 'f-pdu-ref',
          o: 1,
          d: 1,
          r: { t: 1 },
          pv: { kind: 'definitionDefault' },
          lk: 1,
        },
      ],
      extraReferences: [],
      refTargets: [{ d: 2, t: [1] }],
      extraRefTargets: {},
      parentDefs: [{ o: 0, d: [0] }],
      definitionTemplatesOmitted: omittedTemplates,
    },
  };
}

test('normalizeInvokeReplyValue hydrates direct compact project_projection and confirms wire payload is compressed', () => {
  const wireProjection = makeCompactWireProjection({ windowsPaths: true });

  // Independent wire-format compression assertion BEFORE hydration: top-level expanded
  // arrays are empty while compact interned tables carry the projection payload.
  assert.ok(wireProjection.compact, 'wire projection must carry compact payload');
  assert.equal(wireProjection.objects.length, 0, 'wire projection objects must be compacted');
  assert.equal(wireProjection.fields.length, 0, 'wire projection fields must be compacted');
  assert.equal(wireProjection.references.length, 0, 'wire projection references must be compacted');
  assert.deepEqual(
    wireProjection.referenceTargetsByDefinition,
    {},
    'wire referenceTargetsByDefinition must be compacted',
  );

  const wireJsonSize = JSON.stringify(wireProjection).length;
  const reply = {
    inputFingerprint: 'inst:12',
    capabilities: {
      ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'sha-rules' },
      ruleCoverage: [],
    },
    value: wireProjection,
  };

  const normalized = normalizeInvokeReplyValue('project_projection', reply);
  assert.equal(normalized.compact, undefined, 'hydrated projection must drop compact envelope');
  assert.equal(normalized.projectPath, 'D:\\Work\\EditingJourney\\EditingJourney.autra');
  assert.equal(normalized.sources[0].path, 'D:\\Work\\EditingJourney\\config.arxml');
  assert.equal(normalized.objects.length, 2);
  assert.equal(normalized.objects[1].path, '/Root/Measurement');
  assert.deepEqual(normalized.objects[1].lock, {
    reason: 'readOnlySourceFile',
    editableHint: 'Switch file writable',
  });

  const canId = normalized.fields.find((field) => field.definitionId.endsWith('/CanIfTxPduCanId'));
  assert.ok(canId, 'hydrated projection must expose CanIfTxPduCanId descriptor');
  assert.equal(canId.current.state, 'explicit');
  assert.equal(canId.current.value.lexeme, '1105');
  assert.deepEqual(canId.provenance, { kind: 'userExplicit' });
  assert.equal(canId.lock, null);

  const refField = normalized.fields.find((field) => field.definitionId.endsWith('/CanIfTxPduRef'));
  assert.ok(refField);
  assert.deepEqual(refField.provenance, { kind: 'definitionDefault' });
  assert.deepEqual(refField.lock, { reason: 'unsafeXmlContext', editableHint: null });
  assert.equal(normalized.references.length, 1);
  assert.equal(normalized.references[0].targetId, 'obj-sig');
  assert.equal(normalized.references[0].rawPath, '/Root/Measurement');
  assert.equal(
    normalized.referenceTargetsByDefinition[
      '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg/CanIfTxPduRef'
    ]?.[0]?.targetId,
    'obj-sig',
  );
  assert.ok(
    JSON.stringify(normalized).length > wireJsonSize,
    'hydrated projection must expand beyond compact wire representation',
  );
});

test('normalizeInvokeReplyValue hydrates nested value.projection outcomes (e.g. apply_configuration_change)', () => {
  const wireProjection = makeCompactWireProjection();
  assert.ok(wireProjection.compact);
  assert.equal(wireProjection.objects.length, 0);
  assert.equal(wireProjection.fields.length, 0);

  const reply = {
    inputFingerprint: 'inst:13',
    capabilities: {
      ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'sha-rules' },
      ruleCoverage: [],
    },
    value: {
      projection: wireProjection,
      selectionId: 'obj-sig',
      createdIds: [],
      createdFields: [],
    },
  };

  const normalized = normalizeInvokeReplyValue('apply_configuration_change', reply);
  assert.equal(normalized.selectionId, 'obj-sig');
  assert.equal(normalized.projection.compact, undefined);
  assert.equal(normalized.projection.objects.length, 2);
  assert.equal(normalized.projection.objects[1].shortName, 'Measurement');
  assert.equal(normalized.projection.references.length, 1);
  assert.equal(normalized.projection.references[0].rawPath, '/Root/Measurement');
  assert.equal(normalized.projection.fields.length, 2);
});

test('normalizeInvokeReplyValue preserves preview_* replies verbatim and rejects uncached omitted templates', () => {
  const previewValue = {
    revision: 'rev-1',
    files: [{ path: '\\\\?\\D:\\Work\\a.arxml', after: '<AUTOSAR/>' }],
  };
  const returned = normalizeInvokeReplyValue('preview_save_project', {
    inputFingerprint: 'inst:14',
    value: previewValue,
  });
  assert.equal(returned, previewValue);
  assert.equal(returned.files[0].path, '\\\\?\\D:\\Work\\a.arxml');

  const uncachedOmitted = makeCompactWireProjection({ omittedTemplates: true });
  assert.throws(
    () =>
      normalizeInvokeReplyValue('project_projection', {
        inputFingerprint: 'inst:14',
        value: uncachedOmitted,
      }),
    (error) => error instanceof MissingDefinitionTemplatesError,
  );
});
