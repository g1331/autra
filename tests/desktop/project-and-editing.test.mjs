import assert from 'node:assert/strict';
import { existing, explicit, json, openWorkbench } from './support/workbench.mjs';

const {
  check,
  evaluate,
  key,
  until,
  invoke,
  projection,
  input,
  refreshSurface,
  changeSet,
  valueChange,
  apply,
  refuse,
  save,
  fieldBy,
  create,
  selectObject,
  sourceSurface,
} = await openWorkbench('project-and-editing');

let project;

check('create-project-and-source-surface', async () => {
  project = await create('EditingJourney');
  const view = await projection();
  assert.equal(view.sources.length, 7, 'Standard ECU project contains 7 ARXML sources');
  assert.equal(
    await evaluate(`document.querySelector('[data-testid="workspace-name"]')?.textContent?.trim()`),
    'EditingJourney',
    'Toolbar displays the active project name',
  );
  await sourceSurface(view);
});

check('linked-grid-edits-and-rejection', async () => {
  const view = await projection();
  const linkedFields = [
    [view.fields.find((field) => field.definitionId.endsWith('/CanIfRxPduCanId')), '1104'],
    [view.fields.find((field) => field.definitionId.endsWith('/CanIfTxPduCanId')), '1105'],
    [
      view.fields.find((field) => field.definitionId === 'TIMING-EVENT#PERIOD' && field.linkedEdit),
      '0.020',
    ],
  ];
  for (const [parameter, value] of linkedFields) {
    assert(parameter?.linkedEdit, 'Expected linked-edit parameter');
    await selectObject(parameter.objectId);
    const cell = `[data-field-id=${json(parameter.fieldId)}]`;
    await input(cell, value);
    await key('Escape');
    assert.equal(
      await evaluate(`document.querySelector(${json(cell)}).value`),
      parameter.current.value.lexeme,
      'Escape reverts an uncommitted cell draft',
    );
    await input(cell, value);
    await key('Enter');
    await until(
      `!document.querySelector(${json(cell)}).readOnly && !document.querySelector('[data-parameter-row="${parameter.fieldId}"]').classList.contains('unapplied')`,
      'linked grid edit applied',
    );
    assert.equal(
      (await projection()).fields.find((field) => field.fieldId === parameter.fieldId).current.value
        .lexeme,
      value,
    );
    assert.equal(await evaluate(`Boolean(document.querySelector('[role=dialog]'))`), false);
  }

  // A rejected linked period keeps the draft and leaves the committed projection unchanged.
  const [period] = linkedFields[2];
  const cell = `[data-field-id=${json(period.fieldId)}]`;
  const committed = await projection();
  await input(cell, '0.0001');
  await key('Enter');
  await until(
    `Boolean(document.querySelector('[data-parameter-row="${period.fieldId}"] .field-error')) && !document.querySelector(${json(cell)}).readOnly`,
    'linked rejection belongs to the edited cell',
  );
  assert.deepEqual(
    (await projection()).fields.map((field) => field.current),
    committed.fields.map((field) => field.current),
  );
  await key('Escape');
});

check('batch-rejection-structure-and-persistence', async () => {
  const view = await projection();
  const id = fieldBy(view, '/CanIfTxPduCanId');
  const bitSize = fieldBy(view, '/ComBitSize');

  // Atomic batch rejection & revision guard.
  await refuse(
    'prepare_configuration_change',
    { changeSet: changeSet(view, [valueChange(id, '866'), valueChange(bitSize, '65')]) },
    'One invalid member rejects entire batch',
  );
  const good = changeSet(view, [valueChange(id, '866')]);
  const preview = await invoke('prepare_configuration_change', { changeSet: good });
  await refuse(
    'apply_configuration_change',
    {
      changeSet: changeSet(view, [valueChange(id, '867')]),
      changeRevision: preview.changeRevision,
    },
    'Changed draft invalidates confirmation',
  );
  await refuse(
    'prepare_configuration_change',
    {
      changeSet: changeSet(view, [
        valueChange(id, '866', 'first'),
        valueChange(id, '867', 'second'),
      ]),
    },
    'Conflicting fields reject full batch',
  );
  await refuse(
    'read_project_source',
    { sourceId: view.sources[0].path },
    'Arbitrary filesystem path is not a source identity',
  );

  await apply(view, [valueChange(id, '866')]);
  await refuse(
    'apply_configuration_change',
    { changeSet: good, changeRevision: preview.changeRevision },
    'Stale monotonic revision cannot be reused',
    view.inputFingerprint,
  );

  // Rename with incoming-reference closure and create-instance + save/reload persistence.
  const current = await projection();
  const signal = current.objects.find(
    (object) => object.definitionId === '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
  );
  assert(signal, 'Expected ComSignal in standard project');
  const incoming = current.references.filter((edge) => edge.targetId === signal.objectId);
  assert(incoming.length > 0, 'Rename must exercise actual incoming references');
  const renamedResult = await apply(current, [
    {
      op: 'rename-instance',
      changeId: 'rename-signal',
      object: existing(signal.objectId),
      expectedShortName: signal.shortName,
      shortName: 'Measurement',
    },
  ]);
  assert(renamedResult.preview.impacts.some((impact) => impact.incoming));
  const renamed = renamedResult.outcome.projection.objects.find(
    (object) => object.objectId === signal.objectId,
  );
  assert.equal(renamed.shortName, 'Measurement');
  for (const edge of incoming) {
    const actual = renamedResult.outcome.projection.references.find(
      (item) => item.fieldId === edge.fieldId,
    );
    assert.equal(actual.rawPath, renamed.path);
    assert.equal(actual.targetId, signal.objectId);
  }

  const afterRename = await projection();
  await refuse(
    'prepare_configuration_change',
    {
      changeSet: changeSet(afterRename, [
        {
          op: 'remove-instance',
          changeId: 'remove-in-use',
          object: existing(signal.objectId),
          expectedShortName: renamed.shortName,
        },
      ]),
    },
    'Inbound reference removal is unsafe',
  );

  const pduCollection = afterRename.objects.find(
    (object) => object.definitionId === '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection',
  );
  assert(pduCollection, 'Expected EcucPduCollection');
  const createChange = {
    op: 'create-instance',
    changeId: 'new-pdu',
    parent: existing(pduCollection.objectId),
    sourceId: pduCollection.sourceId,
    definitionId: `${pduCollection.definitionId}/Pdu`,
    shortName: 'SpareAcceptancePdu',
  };
  const incomplete = await invoke('prepare_configuration_change', {
    changeSet: changeSet(afterRename, [createChange]),
  });
  assert(incomplete.changeRevision, 'Missing required values permit creation preview');
  await apply(afterRename, [
    {
      op: 'set-value',
      changeId: 'new-length',
      field: {
        kind: 'new',
        object: { kind: 'created', changeId: 'new-pdu' },
        definitionId: `${pduCollection.definitionId}/Pdu/PduLength`,
        entryKey: 'length',
      },
      expected: { state: 'absent' },
      value: explicit('integer', '4'),
    },
    createChange,
  ]);

  await save();
  const reloaded = await refreshSurface(project.manifest);
  assert.equal(
    reloaded.fields.find((field) => field.definitionId.endsWith('/CanIfTxPduCanId')).current.value
      .lexeme,
    '866',
  );
  assert(
    reloaded.objects.some(
      (object) =>
        object.definitionId === '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal' &&
        object.shortName === 'Measurement',
    ),
    'Renamed signal persisted across reload',
  );
  assert(
    reloaded.objects.some((object) => object.shortName === 'SpareAcceptancePdu'),
    'Created Pdu persisted across reload',
  );
});
