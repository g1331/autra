import assert from 'node:assert/strict';
import { access, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SLOT, json, openWorkbench } from './support/workbench.mjs';

const {
  check,
  scratch,
  until,
  capabilities,
  invoke,
  projection,
  click,
  menu,
  refreshSurface,
  sourceBytes,
  unchanged,
  refuse,
  create,
  exportSource,
  packageBytes,
} = await openWorkbench('integration-and-delivery', { requestEvidence: true });

let manifestPath;
let livePath;
let preview;
let userCode;

check('application-initialization-and-create-only', async () => {
  await create('DeliveryJourney', { initAppScaffold: false });
  const before = await projection();
  manifestPath = before.projectPath;
  const root = path.dirname(manifestPath);
  const manifestBytes = await readFile(manifestPath);
  const originalSources = await sourceBytes(before);

  preview = await invoke('preview_application_initialization');
  assert.equal(preview.slots.length, 1);
  assert.equal(preview.slots[0].producerSlot, SLOT);
  assert.equal(preview.files.length, 1);
  assert.deepEqual(
    preview.slots[0].sourcePaths,
    preview.files.map((file) => file.path),
  );
  assert(
    preview.slots[0].generatedHeaders.some((header) => header.startsWith('include/Rte_')),
    'Application contract supplies generated RTE headers',
  );

  livePath = path.join(root, preview.files[0].path);
  await assert.rejects(access(livePath), { code: 'ENOENT' });
  assert.deepEqual(
    await readFile(manifestPath),
    manifestBytes,
    'Initialization preview cannot change project membership',
  );

  await refuse(
    'initialize_application_previewed',
    { preview: { ...preview, revision: '0'.repeat(64) } },
    'Modified application preview cannot publish',
  );

  // Create-only protection: never overwrite a pre-existing user file.
  await mkdir(path.dirname(livePath), { recursive: true });
  const occupied = Buffer.from(
    '/* Independently created user file: initialization must not replace it. */\n',
  );
  await writeFile(livePath, occupied);
  await refuse(
    'initialize_application_previewed',
    { preview },
    'Application initialization is create-only',
  );
  assert.deepEqual(await readFile(livePath), occupied);
  assert.deepEqual(await readFile(manifestPath), manifestBytes);
  await unlink(livePath);

  await menu('初始化用户应用');
  await until(
    `Boolean([...document.querySelectorAll('[role=dialog]')].find(node=>node.textContent.includes(${json(SLOT)})))`,
    'reviewed application initialization dialog',
  );
  assert.deepEqual(await readFile(manifestPath), manifestBytes);
  await assert.rejects(access(livePath), { code: 'ENOENT' });
  await click('确认初始化', "document.querySelector('[role=dialog]')");
  await until(`!document.querySelector('[role=dialog]')`, 'application initialization confirmed');
  assert.deepEqual(await readFile(livePath), Buffer.from(preview.files[0].contents));
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.deepEqual(manifest.applicationInputs, [
    {
      path: preview.files[0].path,
      producerSlot: preview.slots[0].producerSlot,
    },
  ]);
  await unchanged(originalSources);
  await refuse(
    'preview_application_initialization',
    {},
    'Declared live application cannot be initialized again',
  );
});

check('cmake-delivery-and-app-ownership', async () => {
  // Modify the user-owned application source and reload before delivering the pure CMake tree.
  const seed = preview.files[0].contents;
  const writeLine = /^        committed = value;$/m;
  assert.equal([...seed.matchAll(new RegExp(writeLine.source, 'gm'))].length, 1);
  userCode = seed.replace(writeLine, '        value &= 0x7FFFFFFFu;\n$&');
  await writeFile(livePath, userCode);
  await refreshSurface(manifestPath);

  const delivered = await exportSource('StandardDelivery');
  assert.deepEqual(
    await readFile(path.join(delivered.directory, 'app/EchoApplication/EchoApplication.c')),
    Buffer.from(userCode),
    'Delivered app/ source must match the live user bytes',
  );
  await access(path.join(delivered.directory, 'CMakeLists.txt'));
  await access(path.join(delivered.directory, 'generated/src/Rte.c'));
  await access(path.join(delivered.directory, 'bsw'));
  await access(path.join(delivered.directory, 'os'));
  await access(path.join(delivered.directory, 'kernel'));

  const handoff = JSON.parse(
    await readFile(path.join(delivered.directory, 'meta/handoff.json'), 'utf8'),
  );
  const snapshot = handoff.inputSnapshots.find(
    (entry) => entry.packagePath === 'app/EchoApplication/EchoApplication.c',
  );
  assert.equal(snapshot.kind, 'application');
  assert.equal(snapshot.producerSlot, preview.slots[0].producerSlot);
  assert.equal(snapshot.logicalPath, preview.files[0].path);

  // Late edit to live application file invalidates a prepared delivery preview.
  const immutable = await packageBytes(delivered.directory);
  const refusedOutput = path.join(scratch, 'deliveries', 'RefusedLateApplication');
  const prepared = await invoke('preview_ecu_project', {
    outputDirectory: refusedOutput,
    handoff: true,
  });
  const preparedFingerprint = (await capabilities()).fingerprint;
  const laterBytes = Buffer.from(userCode + '\n/* independently changed after preview */\n');
  await writeFile(livePath, laterBytes);
  await assert.rejects(
    invoke(
      'generate_ecu_project',
      {
        outputDirectory: refusedOutput,
        handoff: true,
        revision: prepared.revision,
      },
      preparedFingerprint,
    ),
  );
  await assert.rejects(access(refusedOutput), { code: 'ENOENT' });
  assert.deepEqual(await readFile(livePath), laterBytes);
  await unchanged(immutable);

  // Save-As and Handoff re-import both preserve live user application bytes (zero GCC needed).
  await writeFile(livePath, userCode);
  await refreshSurface(manifestPath);
  const copiedRoot = path.join(scratch, 'projects', 'CopiedLiveApplication');
  const saveAs = await invoke('preview_save_as_project', { directory: copiedRoot });
  await invoke('save_as_project_previewed', { preview: saveAs });
  assert.deepEqual(
    await readFile(path.join(copiedRoot, preview.files[0].path)),
    Buffer.from(userCode),
    'Save-As preserves live user application bytes',
  );

  const importedRoot = path.join(scratch, 'projects', 'ImportedUserApplicationSnapshot');
  await invoke('open_handoff_project', {
    directory: delivered.directory,
    newWorkspaceDirectory: importedRoot,
  });
  assert.deepEqual(
    await readFile(path.join(importedRoot, preview.files[0].path)),
    Buffer.from(userCode),
    'Handoff import restores an independent user application source',
  );
  await unchanged(immutable);
  await refreshSurface(path.join(importedRoot, 'workbench-project.json'));
});
