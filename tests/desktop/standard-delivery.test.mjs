import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile, rename, cp } from 'node:fs/promises';
import path from 'node:path';
import {
  applicationPeriod,
  dialogNamed,
  existing,
  json,
  openWorkbench,
  recordEditedDelivery,
  sha256,
} from './support/workbench.mjs';

const {
  check,
  screenshot,
  resize,
  key,
  selectObject,
  evaluate,
  scratch,
  until,
  invoke,
  projection,
  click,
  input,
  label,
  field,
  menu,
  choose,
  refreshSurface,
  clipboard,
  sourceBytes,
  unchanged,
  apply,
  refuse,
  save,
  create,
  awaitProjectSurfaceReady,
  awaitStandardInspectionReady,
  sourceSurface,
  exportSource,
  packageBytes,
} = await openWorkbench('standard-delivery', { requestEvidence: true });

let gatewayDelivery;
check('seven-source-standard-variant', async () => {
  await create('GatewayReference');
  const view = await projection();
  assert.equal(view.sources.length, 7);
  const savedBytes = await sourceBytes(view);
  await awaitStandardInspectionReady();
  const linkedFields = [
    [view.fields.find((field) => field.definitionId.endsWith('/CanIfRxPduCanId')), '1104'],
    [view.fields.find((field) => field.definitionId.endsWith('/CanIfTxPduCanId')), '1105'],
    [
      view.fields.find((field) => field.definitionId === 'TIMING-EVENT#PERIOD' && field.linkedEdit),
      '0.020',
    ],
  ];
  for (const [parameter, value] of linkedFields) {
    assert(parameter?.linkedEdit);
    await selectObject(parameter.objectId);
    const cell = `[data-field-id=${json(parameter.fieldId)}]`;
    await input(cell, value);
    await key('Escape');
    assert.equal(
      await evaluate(`document.querySelector(${json(cell)}).value`),
      parameter.current.value.lexeme,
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
  // A rejected linked period keeps the draft and every committed linked location.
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
  await screenshot('linked-period-rejected.png');
  await key('Escape');
  for (const [width, height] of [
    [1480, 920],
    [1080, 720],
  ]) {
    await resize(width, height);
    for (const theme of ['light', 'dark']) {
      await click('设置');
      await until(`Boolean(${dialogNamed('设置')})`, 'settings opened');
      await click('外观', "document.querySelector('[role=dialog]')");
      await input(label('主题'), theme);
      await click('保存外观', "document.querySelector('[role=dialog]')");
      await until(
        `(async()=> (await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).appearance === ${json(theme)} && document.documentElement.dataset.theme === ${json(theme)} && Boolean([...document.querySelectorAll('[role=dialog] button')].find(node => node.textContent.trim() === '保存外观' && !node.disabled)))()`,
        'theme saved',
      );
      await key('Escape');
      await until(`!document.querySelector('[role=dialog]')`, 'settings closed');
      await screenshot(`linked-grid-${width}x${height}-${theme}.png`);
    }
  }
  await click('设置');
  await click('界面语言', "document.querySelector('[role=dialog]')");
  await input(label('界面语言'), 'en');
  await until(`document.documentElement.lang === 'en'`, 'English preview');
  await click('Save language', "document.querySelector('[role=dialog]')");
  await until(
    `Boolean([...document.querySelectorAll('[role=dialog] button')].find(node => node.textContent.trim() === 'Save language' && !node.disabled && node.getAttribute('aria-busy') === 'false'))`,
    'English language saved',
  );
  await key('Escape');
  await until(`!document.querySelector('[role=dialog]')`, 'English settings closed');
  await input(cell, '0.0001');
  await key('Enter');
  await until(
    `Boolean(document.querySelector('[data-parameter-row="${period.fieldId}"] .field-error')) && !document.querySelector(${json(cell)}).readOnly`,
    'English rejection',
  );
  await screenshot('linked-grid-1080x720-dark-en-rejected.png');
  await key('Escape');
  for (const value of ['0.030', '0.020']) {
    await input(cell, value);
    await key('Enter');
    await until(
      `!document.querySelector(${json(cell)}).readOnly && !document.querySelector('[data-parameter-row="${period.fieldId}"]').classList.contains('unapplied')`,
      'English linked apply',
    );
    assert.equal(
      (await projection()).fields.find((field) => field.fieldId === period.fieldId).current.value
        .lexeme,
      value,
    );
  }
  await screenshot('linked-grid-1080x720-dark-en.png');
  await click('Settings');
  await click('Interface language', "document.querySelector('[role=dialog]')");
  await input(label('Interface language'), 'zh-CN');
  await until(`document.documentElement.lang === 'zh-CN'`, 'Chinese preview');
  await click('保存语言', "document.querySelector('[role=dialog]')");
  await until(
    `Boolean([...document.querySelectorAll('[role=dialog] button')].find(node => node.textContent.trim() === '保存语言' && !node.disabled && node.getAttribute('aria-busy') === 'false'))`,
    'Chinese language saved',
  );
  await key('Escape');
  await until(`!document.querySelector('[role=dialog]')`, 'Chinese settings closed');
  await resize(1480, 920);
  await menu('标准输入');
  await unchanged(savedBytes);
  await click('预览保存');
  await until(`Boolean(${dialogNamed('保存配置')})`, 'standard source preview');
  await unchanged(savedBytes);
  await click('确认保存', "document.querySelector('[role=dialog]')");
  await until(`!document.querySelector('[role=dialog]')`, 'confirmed standard save');
  await click('重新读取来源');
  await until(
    `Boolean(document.querySelector('[aria-label="标准输入工作区"] .integration-fields label:first-child input:not(:disabled)'))`,
    'standard reopen operation completed',
  );
  const actual = await invoke('inspect_integration');
  assert.equal(applicationPeriod(actual.description), 20);
  assert.deepEqual(
    actual.description.signals.map((signal) => signal.canId),
    [1104, 1105],
  );
  for (const source of savedBytes.filter((source) =>
    ['types.arxml', 'services.arxml', 'composition.arxml'].includes(path.basename(source.path)),
  ))
    assert.deepEqual(await readFile(source.path), source.bytes);
  const reopened = await projection();
  const reopenedBytes = await sourceBytes(reopened);
  await sourceSurface(reopened);
  // Mainline deliveries compile the project's own user application.
  await menu('初始化用户应用…');
  await until(
    `Boolean(document.querySelector('[role=dialog]'))`,
    'application initialization preview',
  );
  await click('确认初始化', "document.querySelector('[role=dialog]')");
  await until(`!document.querySelector('[role=dialog]')`, 'application initialization confirmed');
  await awaitProjectSurfaceReady();
  // The delivery page previews; the preview dialog is the only confirmation (no native dialog).
  const pageOutput = path.join(scratch, 'deliveries', 'GatewayReference-page');
  await click('源码交付', "document.querySelector('.context-toolbar')");
  await input(label('源码输出目录'), pageOutput);
  await click('预览源码');
  const handoff = await evaluate(
    `document.querySelector('[data-testid=ecu-delivery] input[type=checkbox]').checked`,
  );
  const generation = dialogNamed(handoff ? '导出 ECU 交接包' : '生成源码');
  await until(`Boolean(${generation})`, 'generation preview dialog');
  const summary = await evaluate(`${generation}.querySelector('footer').textContent`);
  assert(
    summary.includes(`个文件将写入 ${pageOutput}`),
    `Write summary names the target: ${summary}`,
  );
  await assert.rejects(access(pageOutput), { code: 'ENOENT' });
  await click(handoff ? '确认导出' : '确认生成', generation);
  await until(
    `!document.querySelector('[role=dialog]') && !document.querySelector('[role=status]')?.textContent.startsWith('正在')`,
    'generation confirmed once from the dialog',
  );
  await access(path.join(pageOutput, 'CMakeLists.txt'));
  gatewayDelivery = await exportSource('GatewayReference-source');
  await recordEditedDelivery(
    gatewayDelivery,
    path.dirname(reopened.projectPath),
    savedBytes,
    reopenedBytes,
    {
      periodMs: applicationPeriod(actual.description),
      canIds: actual.description.signals.map((signal) => signal.canId),
    },
  );
});
check('v2-relocation-snapshot-import-and-refusals', async () => {
  const delivery = gatewayDelivery;
  const previous = await projection();
  const liveBytes = await sourceBytes(previous);
  const originalDirectory = delivery.directory;
  const relocated = path.join(scratch, 'deliveries', 'RelocatedGateway-source');
  await rename(originalDirectory, relocated);
  await assert.rejects(access(originalDirectory), { code: 'ENOENT' });
  delivery.directory = relocated;
  const immutable = await packageBytes(relocated);
  const destination = path.join(scratch, 'projects', 'ImportedGatewaySnapshot');
  await mkdir(destination);
  await choose(
    'directory',
    relocated,
    async () => {
      await menu('导入 ECU 交接包…');
      await click('选择…', "document.querySelector('[role=dialog]')");
    },
    async () => {
      await until(
        `${dialogNamed('导入 ECU 交接包')}?.querySelector('[aria-label="交接包目录"]')?.value === ${json(relocated)}`,
        'actual v2 import destination dialog',
      );
      return evaluate(
        `${dialogNamed('导入 ECU 交接包')}.querySelector('[aria-label="交接包目录"]').value`,
      );
    },
  );
  await choose(
    'directory',
    destination,
    () =>
      click(
        '选择…',
        `[...document.querySelectorAll('[role=dialog] label')].find((node) => node.textContent.startsWith('新工程目录'))`,
      ),
    async () => {
      await until(
        `document.querySelector('[role=dialog] [aria-label="新工程目录"]')?.value === ${json(destination)}`,
        'actual v2 import destination selection',
      );
      return evaluate(`document.querySelector('[role=dialog] [aria-label="新工程目录"]').value`);
    },
  );
  await click('导入', "document.querySelector('[role=dialog]')");
  await until(
    `!document.querySelector('[role=dialog]') && Boolean(document.querySelector('.document-tabs'))`,
    'actual v2 source reconstruction published',
  );
  // Inspecting the reconstructed seven sources takes minutes in a debug build.
  await awaitStandardInspectionReady(300000);
  const imported = await projection();
  assert.notEqual(imported.workspaceEpoch, previous.workspaceEpoch);
  assert.equal(imported.sources.length, 7);
  const metadata = JSON.parse(await readFile(path.join(relocated, 'meta/handoff.json'), 'utf8'));
  for (const input of metadata.inputSnapshots) {
    assert.deepEqual(
      await readFile(path.join(destination, input.logicalPath)),
      await readFile(path.join(relocated, input.packagePath)),
      'Reimport reconstructs independent exact source snapshots',
    );
  }
  await unchanged(immutable);
  await unchanged(liveBytes);
  await refuse(
    'read_project_source',
    { sourceId: previous.sources[0].sourceId },
    'V2 import rejects identities from the previous live project',
  );
  const plan = await invoke('inspect_integration');
  assert.equal(applicationPeriod(plan.description), 20);
  assert.deepEqual(
    plan.description.signals.map((signal) => signal.canId),
    [1104, 1105],
  );
  await refuse(
    'open_handoff_project',
    { directory: relocated, newWorkspaceDirectory: destination },
    'V2 import cannot overwrite an occupied live project',
  );
  const retained = await sourceBytes(imported);
  for (const kind of [
    'unknownFormat',
    'ruleIdentity',
    'duplicateSnapshots',
    'payloadBytes',
  ]) {
    const variant = path.join(scratch, 'deliveries', `v2-refused-${kind}`);
    await cp(relocated, variant, {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
    if (kind === 'payloadBytes') {
      const source = path.join(variant, metadata.inputSnapshots[0].packagePath);
      await writeFile(
        source,
        Buffer.concat([await readFile(source), Buffer.from('\n<!-- external snapshot edit -->\n')]),
      );
    } else {
      const altered = structuredClone(metadata);
      if (kind === 'unknownFormat') altered.format = 'unknown-handoff-v99';
      if (kind === 'ruleIdentity')
        altered.resourceIdentities.ruleSetIdentity.sha256 = '0'.repeat(64);
      if (kind === 'duplicateSnapshots')
        altered.inputSnapshots.push({ ...altered.inputSnapshots[0] });
      await writeFile(path.join(variant, 'meta/handoff.json'), json(altered));
      const targetPath = path.join(variant, 'target.json');
      const target = JSON.parse(await readFile(targetPath, 'utf8'));
      target.nativeDelivery = altered;
      await writeFile(targetPath, json(target));
    }
    const variantBytes = await packageBytes(variant);
    const refusedDestination = path.join(scratch, 'projects', `RefusedV2-${kind}`);
    await refuse(
      'open_handoff_project',
      { directory: variant, newWorkspaceDirectory: refusedDestination },
      `V2 ${kind} refusal`,
    );
    await assert.rejects(access(refusedDestination), { code: 'ENOENT' });
    await unchanged(variantBytes);
    await unchanged(retained);
  }
  const generatedMetadata = path.join(relocated, 'meta/handoff.json');
  const originalMetadata = await readFile(generatedMetadata);
  const modifiedMetadata = Buffer.concat([originalMetadata, Buffer.from(' ')]);
  await writeFile(generatedMetadata, modifiedMetadata);
  await refuse(
    'preview_ecu_project',
    { outputDirectory: relocated, handoff: true },
    'Modified generator-owned delivery cannot be silently overwritten',
  );
  assert.deepEqual(await readFile(generatedMetadata), modifiedMetadata);
  await writeFile(generatedMetadata, originalMetadata);
  await unchanged(immutable);
  await refreshSurface(imported.projectPath);
});
