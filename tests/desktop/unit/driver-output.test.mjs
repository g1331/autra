import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { captureDriverOutput } from '../support/driver.mjs';

const cleanups = [];
after(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function tempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'desktop-driver-output-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('captureDriverOutput preserves split multi-byte UTF-8 records in order', async () => {
  const dir = await tempDir();
  const driver = { stdout: new PassThrough(), stderr: new PassThrough() };
  const observed = [];
  const complete = captureDriverOutput(driver, dir, (chunk) => observed.push(Buffer.from(chunk)));

  const record = Buffer.from('AUTOSAR_NATIVE_REQUEST {"id":1,"stage":"returned","text":"项目"}\n');
  const split = record.indexOf(Buffer.from('项目')) + 1;
  driver.stderr.write(record.subarray(0, split));
  driver.stdout.write('driver-ready\n');
  driver.stderr.end(record.subarray(split));
  driver.stdout.end();

  const failures = await complete;
  assert.deepEqual(failures, [null, null]);
  assert.equal(
    await readFile(path.join(dir, 'driver.stderr.log'), 'utf8'),
    record.toString('utf8'),
  );
  assert.equal(await readFile(path.join(dir, 'driver.stdout.log'), 'utf8'), 'driver-ready\n');
  assert.deepEqual(Buffer.concat(observed), record);
});

test('captureDriverOutput reports destination write failures without hanging', async () => {
  const dir = await tempDir();
  const blocked = path.join(dir, 'driver.stderr.log');
  await mkdir(blocked);
  const driver = { stdout: new PassThrough(), stderr: new PassThrough() };
  const complete = captureDriverOutput(driver, dir);

  driver.stdout.end('ok\n');
  driver.stderr.end('cannot-write-to-directory\n');

  const [stdoutFailure, stderrFailure] = await complete;
  assert.equal(stdoutFailure, null);
  assert(stderrFailure instanceof Error);
  assert.equal(stderrFailure.path, blocked);
  assert(['EISDIR', 'EACCES', 'EPERM'].includes(stderrFailure.code));
});
