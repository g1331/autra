import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { startEvidence, threadCounters } from '../support/evidence.mjs';

const cleanups = [];
after(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

test('threadCounters parses kernel fields after parenthesized process names', () => {
  const fields = Array.from({ length: 22 }, (_, index) => String(index + 100));
  fields[0] = 'S';
  assert.deepEqual(threadCounters(`417 (worker (native) request) ${fields.join(' ')}\n`), {
    state: 'S',
    identity: '119',
    minorFaults: 107,
    majorFaults: 109,
    userTicks: 111,
    systemTicks: 112,
  });
});

test('startEvidence records page lifecycle and request intervals without privileged probes', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'desktop-evidence-'));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));

  const evidence = await startEvidence(directory, { port: 31001, nativePort: 31002 }, async () => [
    { pid: process.pid, name: 'TestHost' },
  ]);
  try {
    await evidence.attach();
    await evidence.record({ id: 9, evaluation: 23, phase: 'started' });
    const response = await fetch(evidence.endpoint, {
      method: 'POST',
      body: JSON.stringify({ id: 23, stage: 'entered' }),
    });
    assert.equal(response.status, 204);
    await evidence.record({
      id: 9,
      evaluation: 23,
      phase: 'failed',
      error: 'TimeoutError: controlled receipt timeout',
    });
  } finally {
    await evidence.close();
  }

  const readJsonl = async (file) =>
    (await readFile(path.join(directory, file), 'utf8')).trim().split('\n').map(JSON.parse);

  assert.deepEqual(
    (await readJsonl('request-intervals.jsonl')).map((row) => [row.id, row.phase, row.error]),
    [
      [9, 'started', undefined],
      [9, 'failed', 'TimeoutError: controlled receipt timeout'],
    ],
  );
  assert.deepEqual((await readJsonl('page-lifecycle.jsonl'))[0].sample, {
    id: 23,
    stage: 'entered',
  });
  assert.deepEqual(
    JSON.parse(await readFile(path.join(directory, 'probe-capture.json'), 'utf8')).errors,
    [],
  );
});
