import assert from 'node:assert/strict';
import { dialogNamed, existing, explicit, json, openWorkbench } from './support/workbench.mjs';

const {
  check,
  evaluate,
  key,
  pointer,
  until,
  invoke,
  projection,
  click,
  input,
  refreshSurface,
  sourceBytes,
  unchanged,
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
  assert.equal(
    await evaluate(
      `Boolean(document.querySelector('[data-testid="breadcrumb-bar"]') && document.querySelector('[data-testid="nav-rail-testbench"]') && !document.querySelector('[data-testid="stage-pipeline"]') && !document.querySelector('[data-testid="auxiliary-drawer"]'))`,
    ),
    true,
    'New centered dual-column shell landmarks are mounted with auxiliary drawer collapsed',
  );

  // Navigate from the living architecture overview into the communication bit-grid view and back.
  await click('架构全景', "document.querySelector('.document-tabs')");
  await until(
    `Boolean(document.querySelector('[data-testid="architecture-canvas"] .mod-card[data-mod="Com"]'))`,
    'living architecture Com card ready',
  );
  const comCard = await evaluate(`(() => {
    const node = document.querySelector('[data-testid="architecture-canvas"] .mod-card[data-mod="Com"]');
    node.scrollIntoView({block:'nearest',inline:'nearest'});
    const box = node.getBoundingClientRect();
    return {x:box.x+box.width/2,y:box.y+box.height/2};
  })()`);
  await pointer(comCard.x, comCard.y);
  await until(
    `Boolean(document.querySelector('[data-testid="communication-view"]') && document.querySelector('[data-testid="signal-bit-grid"]'))`,
    'communication bit-grid view opened from architecture card',
  );
  await key('Escape');
  assert.equal(
    await evaluate(`Boolean(document.querySelector('[data-testid="communication-view"]'))`),
    true,
    'Bare Escape keeps the active communication view open',
  );
  await click('架构全景', "document.querySelector('.document-tabs')");
  await until(
    `Boolean(document.querySelector('[data-testid="architecture-canvas"]'))`,
    'document tab returns from domain view to architecture overview',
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
  await until(
    `document.querySelector(${json(cell)})?.value === '0.020' && !document.querySelector('[data-parameter-row="${period.fieldId}"]')?.classList.contains('unapplied')`,
    'rejected period draft reverted before save preview',
  );

  // Verify the Git Diff save preview dialog (unified, split, semantic summary) and confirmed save.
  const beforeSaveBytes = await sourceBytes(committed);
  await click('保存前预览差异', "document.querySelector('.context-toolbar')");
  await until(
    `Boolean(${dialogNamed('保存配置')}) && Boolean(document.querySelector('[data-testid="git-diff-viewer"] .git-diff-table.is-unified .diff-add'))`,
    'Git Diff save preview dialog ready with unified additions',
  );
  await unchanged(beforeSaveBytes);
  await click('分栏对比', "document.querySelector('[role=dialog]')");
  await until(
    `Boolean(document.querySelector('[data-testid="git-diff-viewer"] .git-diff-table.is-split'))`,
    'Git Diff split layout active',
  );
  await click('业务语义摘要', "document.querySelector('[role=dialog]')");
  await until(
    `Boolean(document.querySelector('[data-testid="git-diff-viewer"] .diff-summary-table tbody tr'))`,
    'Git Diff semantic summary populated',
  );
  await click('确认保存', "document.querySelector('[role=dialog]')");
  await until(
    `!document.querySelector('[role=dialog]') && !(document.querySelector('.context-toolbar [role=status]'))`,
    'save preview confirmed and closed',
  );
  await until(
    `(async () => !(await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).operation)()`,
    'save backend operation settled',
  );
  assert.equal((await projection()).dirty, false, 'Confirmed Git Diff save clears dirty flag');
  if (await evaluate(`Boolean(document.querySelector('.notice-toast-close'))`)) {
    await click('关闭提示', "document.querySelector('.notice-toast')");
    await until(`!document.querySelector('.notice-toast')`, 'previous save toast dismissed');
  }

  // Verify direct save from the primary toolbar Save button writes without opening a preview dialog.
  const beforeDirectSaveBytes = await sourceBytes(committed);
  await input(cell, '0.025');
  await key('Enter');
  await until(
    `!document.querySelector(${json(cell)}).readOnly && !document.querySelector('[data-parameter-row="${period.fieldId}"]').classList.contains('unapplied')`,
    'linked period edited before direct save',
  );
  assert.equal((await projection()).dirty, true, 'Edit marks workspace dirty before direct save');
  await click('保存', "document.querySelector('.context-toolbar')");
  await until(
    `!document.querySelector('[role=dialog]') && Boolean(document.querySelector('[data-testid="workspace-notice-toast"][data-tone="success"]')) && !(document.querySelector('.context-toolbar [role=status]'))`,
    'direct save completed with success toast and no confirmation modal',
  );
  await until(
    `(async () => !(await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).operation)()`,
    'direct save backend operation settled',
  );
  assert.equal((await projection()).dirty, false, 'Direct save clears dirty flag');
  assert.notDeepEqual(
    await sourceBytes(committed),
    beforeDirectSaveBytes,
    'Direct save persisted edited ARXML bytes to disk',
  );
  if (await evaluate(`Boolean(document.querySelector('.notice-toast-close'))`)) {
    await click('关闭提示', "document.querySelector('.notice-toast')");
    await until(`!document.querySelector('.notice-toast')`, 'direct save toast dismissed');
  }
});

check('batch-rejection-structure-and-persistence', async () => {
  const view = await projection();
  const id = fieldBy(view, '/CanIfTxPduCanId');
  const bitSize = fieldBy(view, '/ComBitSize');

  // Atomic batch rejection & revision guard.
  await refuse(
    'prepare_configuration_change',
    {
      changeSet: changeSet(view, [valueChange(id, '866'), valueChange(bitSize, '65')]),
    },
    'One invalid member rejects entire batch',
  );
  const good = changeSet(view, [valueChange(id, '866')]);
  const preview = await invoke('prepare_configuration_change', {
    changeSet: good,
  });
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
