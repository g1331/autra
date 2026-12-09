import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { WebDriver, evaluateInPage } from '../support/webdriver.mjs';

const cleanups = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function driver(handler) {
  const scratch = await mkdtemp(path.join(os.tmpdir(), 'desktop-webdriver-'));
  cleanups.push(() => rm(scratch, { recursive: true, force: true }));
  const server = createServer(handler);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  cleanups.push(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  const log = path.join(scratch, 'webdriver.jsonl');
  return { client: new WebDriver(`http://127.0.0.1:${server.address().port}`, log), log };
}

test('WebDriver refresh waits for navigation response before subsequent query', async () => {
  let completeNavigation;
  let sawRefresh;
  const started = new Promise((resolve) => (sawRefresh = resolve));
  const requests = [];
  const { client, log } = await driver(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push({ method: request.method, url: request.url, body: JSON.parse(body) });
    if (request.url.endsWith('/refresh')) {
      completeNavigation = () => response.end(JSON.stringify({ value: null }));
    } else response.end(JSON.stringify({ value: { newDocument: true } }));
    sawRefresh();
  });

  const navigation = (async () => {
    await client.refresh('/session/native');
    return client.request('POST', '/session/native/execute/sync', {
      script: 'return {newDocument: true}',
      args: [],
    });
  })();
  cleanups.push(async () => {
    completeNavigation?.();
    await navigation.catch(() => undefined);
  });

  await started;
  assert.deepEqual(requests, [{ method: 'POST', url: '/session/native/refresh', body: {} }]);
  completeNavigation();
  assert.deepEqual(await navigation, { newDocument: true });
  const entries = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(
    entries.filter((entry) => entry.phase === 'completed').map((entry) => entry.route),
    ['/session/refresh', '/session/execute/sync'],
  );
});

test('WebDriver refresh preserves HTTP error details without retrying', async () => {
  let count = 0;
  const { client, log } = await driver((_request, response) => {
    count += 1;
    response.writeHead(404, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ value: { error: 'no such window', message: 'closed' } }));
  });
  await assert.rejects(client.refresh('/session/native'), /no such window/);
  assert.equal(count, 1);
  const last = (await readFile(log, 'utf8')).trim().split('\n').map(JSON.parse).at(-1);
  assert.deepEqual(last.error, { error: 'no such window', message: 'closed' });
});

test('evaluateInPage serializes undefined to null and captures rejections', async () => {
  const prevWindow = globalThis.window;
  const prevLocation = globalThis.location;
  const prevDocument = globalThis.document;
  globalThis.window = {};
  globalThis.location = { href: 'tauri://localhost/' };
  globalThis.document = { readyState: 'complete' };
  try {
    const okEncoded = await new Promise((resolve) =>
      evaluateInPage('({ a: 1, b: undefined })', 7, resolve, null),
    );
    assert.deepEqual(JSON.parse(okEncoded), { value: { a: 1, b: null } });

    const argsEncoded = await new Promise((resolve) =>
      evaluateInPage('(left, right) => left + ":" + right', 9, resolve, null, ['a', '";alert(1)']),
    );
    assert.deepEqual(JSON.parse(argsEncoded), { value: 'a:";alert(1)' });

    const errEncoded = await new Promise((resolve) =>
      evaluateInPage('Promise.reject(new Error("boom"))', 8, resolve, null),
    );
    assert.match(JSON.parse(errEncoded).error, /boom/);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevLocation === undefined) delete globalThis.location;
    else globalThis.location = prevLocation;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});
