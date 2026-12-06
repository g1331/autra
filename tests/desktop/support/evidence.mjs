import { appendFile, readFile, readdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

const clock = () => ({
  at: Date.now(),
  monoNs: process.hrtime.bigint().toString(),
});

// Kernel clock ticks/fault counts, keyed by start time so a recycled TID never
// inherits a previous thread's interval.
export function threadCounters(stat) {
  const fields = stat
    .slice(stat.lastIndexOf(') ') + 2)
    .trim()
    .split(/\s+/);
  return {
    state: fields[0],
    identity: fields[19],
    minorFaults: Number(fields[7]),
    majorFaults: Number(fields[9]),
    userTicks: Number(fields[11]),
    systemTicks: Number(fields[12]),
  };
}

/**
 * Lightweight request-interval and page-lifecycle evidence logger for desktop
 * E2E sessions (no privileged bpftrace/tcpdump or hardcoded ELF offsets).
 */
export async function startEvidence(directory, _ports, processTree) {
  let writes = Promise.resolve();
  const errors = [];
  const save = (name, value) => {
    writes = writes
      .then(() =>
        appendFile(
          path.join(directory, name),
          typeof value === 'string' ? value : JSON.stringify({ ...clock(), ...value }) + '\n',
        ),
      )
      .catch((error) => {
        errors.push(String(error));
      });
    return writes;
  };
  const server = createServer(async (request, response) => {
    request.setEncoding('utf8');
    let body = '';
    for await (const chunk of request) body += chunk;
    try {
      await save('page-lifecycle.jsonl', {
        received: clock(),
        sample: JSON.parse(body),
      });
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.writeHead(204).end();
    } catch (error) {
      errors.push(String(error));
      response.writeHead(400).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  server.unref();
  const endpoint = `http://127.0.0.1:${server.address().port}/page`;

  let timer;
  let sampling;
  let closed = false;
  let request;
  const previous = new Map();
  async function sample() {
    const context = request;
    const tree = await processTree();
    for (const item of [...tree, { pid: process.pid, name: 'Node' }]) {
      const started = clock();
      try {
        const tasks = await readdir(`/proc/${item.pid}/task`);
        for (const tid of tasks) {
          const readStarted = clock();
          try {
            const current = threadCounters(
              await readFile(`/proc/${item.pid}/task/${tid}/stat`, 'utf8'),
            );
            const key = `${item.pid}/${tid}/${current.identity}`;
            const before = previous.get(key);
            const delta = before
              ? Object.fromEntries(
                  ['minorFaults', 'majorFaults', 'userTicks', 'systemTicks'].map((field) => [
                    field,
                    current[field] - before.current[field],
                  ]),
                )
              : null;
            const wchan = await readFile(`/proc/${item.pid}/task/${tid}/wchan`, 'utf8');
            const finished = clock();
            await save('interval-threads.jsonl', {
              request: context,
              pid: item.pid,
              name: item.name,
              tid,
              readStarted,
              finished,
              current,
              previous: before?.finished,
              previousRequest: before?.request,
              withinRequest: Boolean(
                context && request?.id === context.id && before?.request?.id === context.id,
              ),
              delta,
              wchan,
            });
            previous.set(key, { current, finished, request: context });
          } catch (error) {
            await save('interval-threads.jsonl', {
              request: context,
              pid: item.pid,
              tid,
              readStarted,
              error: String(error),
            });
          }
        }
      } catch (error) {
        await save('interval-threads.jsonl', {
          pid: item.pid,
          started,
          error: String(error),
        });
      }
    }
  }
  function schedule() {
    if (closed) return;
    timer = setTimeout(() => {
      sampling = sample()
        .catch((error) => errors.push(String(error)))
        .finally(schedule);
    }, 1000);
    timer.unref();
  }
  return {
    endpoint,
    async attach() {
      const tree = await processTree();
      await save('probe-owners.jsonl', { tree, node: process.pid });
      await sample();
      schedule();
    },
    async record(value) {
      if (value.phase === 'started') request = { id: value.id, evaluation: value.evaluation };
      if (['completed', 'failed'].includes(value.phase)) request = undefined;
      await save('request-intervals.jsonl', { ...value, script: undefined });
      if (value.phase === 'failed') {
        await sampling;
        await sample();
      }
    },
    async close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      await sampling;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await writes;
      await writeFile(
        path.join(directory, 'probe-capture.json'),
        JSON.stringify({ ...clock(), errors }, null, 2),
      );
    },
  };
}
