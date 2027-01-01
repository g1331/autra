// Shared workbench operations for the native desktop tests. Every action goes
// through the real WebView, native dialogs and the unchanged Tauri IPC transport.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import {
  access,
  appendFile,
  mkdir,
  readFile,
  writeFile,
  readdir,
  open as openFile,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { hydrateIpcResult } from '../../../ui/src/ipc/hydrateProjection.ts';
import { launch } from './driver.mjs';
import { createBuiltinInputs } from './inputs.mjs';
import {
  collapsiblesSettled,
  findButton,
  findSelectOption,
  isSelectTrigger,
  readVirtualCodeWindow,
  sampleDomQuery,
  selectPopoverOpen,
  splitSourceLines,
  stableClickPoint,
  standardInspectionReady,
  virtualCodeWindowMatches,
} from './readiness.mjs';

export const explicit = (kind, lexeme) => ({
  state: 'explicit',
  value: { kind, lexeme },
});
export const existing = (objectId) => ({ kind: 'existing', objectId });
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const json = JSON.stringify;

// Fixed WebView functions. Dynamic selectors, labels and values travel only in
// WebDriver arguments instead of being interpolated into evaluated JS source.
const setCommandSearch = `(command) => {
  const input = document.querySelector('[role=dialog]:not([inert]) input[aria-label="搜索命令"]');
  if (!input || input.disabled || input.readOnly || !input.getClientRects().length) return false;
  input.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, command);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}`;

const commandClickPoint = `((stable) => (command) => stable(() => {
  const input = document.querySelector('[role=dialog]:not([inert]) input[aria-label="搜索命令"]');
  if (input?.value !== command) return null;
  return [...input.closest('[role=dialog]').querySelectorAll('[role=option]')].find(node =>
    node.firstChild?.textContent.trim() === command &&
    node.getAttribute('aria-disabled') !== 'true' &&
    node.getClientRects().length && !node.closest('[hidden], [inert]')
  );
}))(${stableClickPoint.toString()})`;

function findFieldControl(doc, name) {
  return (
    [...doc.querySelectorAll('label')]
      .find((node) => {
        const copy = node.cloneNode(true);
        copy
          .querySelectorAll('input,select,textarea,button,option')
          .forEach((child) => child.remove());
        const text = copy.textContent.replace(/\s+/g, ' ').trim();
        return text === name || text.startsWith(`${name} `);
      })
      ?.querySelector('input,select,textarea,button[role="combobox"]') ?? null
  );
}

function findOwnedLog(doc, tail) {
  return (
    [...doc.querySelectorAll('.owned-log')].find(
      (node) => node.querySelector('pre')?.textContent === tail,
    ) ?? null
  );
}

export const selectorClickPoint = `((stable, settled) => (selector) =>
  stable(() => document.querySelector(selector), document, settled)
)(${stableClickPoint.toString()}, ${collapsiblesSettled.toString()})`;

export const fieldClickPoint = `((findField, stable, settled) => (name) =>
  stable(() => findField(document, name), document, settled)
)(${findFieldControl.toString()}, ${stableClickPoint.toString()}, ${collapsiblesSettled.toString()})`;

export const fieldPresent = `((findField) => (name) =>
  Boolean(findField(document, name))
)(${findFieldControl.toString()})`;

export const importFormReady = `((present) => (name) =>
  !document.querySelector('[role=dialog]') && present(name)
)(${fieldPresent})`;

export const fieldDisclosureSettled = `((findField, settled) => (name) => {
  const panel = findField(document, name)?.closest('.collapsible-grid');
  if (!panel || panel.dataset.open !== 'true' || panel.hasAttribute('inert')) return false;
  return settled(panel.closest('.start-form-section') ?? document);
})(${findFieldControl.toString()}, ${collapsiblesSettled.toString()})`;

export const selectOptionClickPoint = `((find, stable, settled) => (value) =>
  stable(() => find(document, value), document, settled)
)(${findSelectOption.toString()}, ${stableClickPoint.toString()}, ${collapsiblesSettled.toString()})`;

export const objectRowClickPoint = `((stable, settled) => (objectId) =>
  stable(
    () =>
      [...document.querySelectorAll('[role=tree] [data-object-id]')]
        .find((node) => node.dataset.objectId === objectId)
        ?.querySelector('.tree-name') ??
      [...document.querySelectorAll('[data-object-row]')]
        .find((row) => row.dataset.objectRow === objectId)
        ?.querySelector('button.table-link'),
    document,
    settled,
  )
)(${stableClickPoint.toString()}, ${collapsiblesSettled.toString()})`;

export const probeInputTarget = `((findField, isSelect) => (kind, key, description) => {
  const node = kind === 'selector' ? document.querySelector(key) : findField(document, key);
  if (!node || node.disabled || node.readOnly || !node.getClientRects().length) {
    throw new Error('Actual input not editable: ' + description);
  }
  return isSelect(node);
})(${findFieldControl.toString()}, ${isSelectTrigger.toString()})`;

export const selectPopoverClosed = `((findField, popoverOpen) => (kind, key) => {
  const node = kind === 'selector' ? document.querySelector(key) : findField(document, key);
  return !popoverOpen(document) && node?.getAttribute('aria-expanded') !== 'true';
})(${findFieldControl.toString()}, ${selectPopoverOpen.toString()})`;

export const setInputTargetValue = `((findField) => (kind, key, description, value) => {
  const node = kind === 'selector' ? document.querySelector(key) : findField(document, key);
  if (!node || node.disabled || node.readOnly || !node.getClientRects().length) {
    throw new Error('Actual input not editable: ' + description);
  }
  node.focus();
  if (node.tagName === 'SELECT') {
    node.value = value;
    node.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    Object.getOwnPropertyDescriptor(
      node.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
      'value',
    ).set.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }
  return true;
})(${findFieldControl.toString()})`;

export const treeObjectVisible = `(objectId) => Boolean(
  [...document.querySelectorAll('[role=tree] [data-object-id]')]
    .find((node) => node.dataset.objectId === objectId)
    ?.querySelector('.tree-name'),
)`;

export const objectFocusSettled = `(objectId) =>
  document.querySelector('[data-object-title]')?.dataset.objectTitle === objectId ||
  [...document.querySelectorAll('[data-object-row]')].some(
    (row) => row.dataset.objectRow === objectId && row.getAttribute('aria-current') === 'true',
  ) ||
  Boolean(document.querySelector('[role=dialog],[role=alertdialog]'))`;

export const containerObjectFocused = `(objectId) =>
  document.querySelector('[data-object-title]')?.dataset.objectTitle === objectId`;

export const ownedLogByTail = `((findOwned) => (tail) => findOwned(document, tail))(${findOwnedLog.toString()})`;

export const ownedLogDisclosureClickPoint = `((findOwned, stable, settled) => (tail) =>
  stable(
    () =>
      findOwned(document, tail)?.closest('.disclosure')?.querySelector('.disclosure-trigger') ??
      null,
    document,
    settled,
  )
)(${findOwnedLog.toString()}, ${stableClickPoint.toString()}, ${collapsiblesSettled.toString()})`;

// Resolve the target again on every frame, including scoped and data-dependent
// targets that cannot be identified by a CSS selector alone.
export function createSelectorClick(until, pointer) {
  return async function clickSelector(target) {
    const { resolver, args, description } =
      typeof target === 'string'
        ? { resolver: selectorClickPoint, args: [target], description: target }
        : (target ?? {});
    if (typeof resolver !== 'string' || !Array.isArray(args) || typeof description !== 'string') {
      throw new TypeError('Expected a CSS selector or { resolver, args, description }');
    }
    const point = await until(
      resolver,
      `actual target ready and stable: ${description}`,
      undefined,
      undefined,
      args,
    );
    await pointer(point.x, point.y);
  };
}

// A concurrent workspace commit can invalidate the fingerprint between the
// capabilities and projection requests. Only transition polls use this sample.
export async function sampleProjection(projection) {
  try {
    return await projection();
  } catch (error) {
    if (error.ipc?.key !== 'backend.workbench.stale_delivery') throw error;
    return null;
  }
}

/**
 * Page expression for the open dialog with this accessible name. Radix portals
 * dialogs to the body and names them through aria-labelledby (ADR 0019).
 */
export const dialogNamed = (name) =>
  `[...document.querySelectorAll('[role=dialog],[role=alertdialog]')].find(node => (document.getElementById(node.getAttribute('aria-labelledby'))?.textContent ?? node.getAttribute('aria-label'))?.trim() === ${JSON.stringify(name)})`;
// Independent identities of the built-in standard ECU template on the mainline.
export const SLOT = 'singlecore-ecu-v1:/Application/ReferenceComposition/EchoApplicationInstance';
export const applicationPeriod = (description) =>
  description.schedule.entities.find((entity) => entity.application).periodMs;

/**
 * Start the application for one test file, select the Chinese interface used
 * by the assertions and return the workbench operations. The session closes
 * after the file's tests.
 */
// Windows replies carry verbatim `\\?\D:\…` paths; compare them in the form
// the workbench displays (ui/src/pathDisplay.ts).
export function displayPaths(value) {
  if (typeof value === 'string') return value.replace(/^\\\\\?\\(?=[A-Za-z]:\\)/, '');
  if (Array.isArray(value)) return value.map(displayPaths);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, displayPaths(item)]),
    );
  return value;
}

/**
 * Hydrates compact IPC projection payloads (both direct `ProjectProjection` replies
 * and nested `{ projection: ProjectProjection }` outcomes) using the production
 * `hydrateIpcResult` decoder, then normalizes verbatim Windows paths for comparison.
 * Preview replies are returned verbatim because they are echoed back to the backend.
 */
export function normalizeInvokeReplyValue(command, reply) {
  if (command.startsWith('preview_')) return reply.value;
  hydrateIpcResult(command, reply);
  return displayPaths(reply.value);
}

export async function openWorkbench(name, options) {
  const session = await launch(name, options);
  const { evaluate, screenshot, resize, key, pointer, media, scratch, platform } = session;
  const ipcLog = await openFile(path.join(scratch, 'ipc.jsonl'), 'w');
  let failed = false;
  let lastQuery;
  let failureEvidence;
  let closing;
  const shutdown = () =>
    (closing ??= (async () => {
      try {
        await ipcLog.close();
      } finally {
        await session.close();
      }
    })());
  after(async () => {
    try {
      if (failed) {
        await screenshot('failure.png').catch(() => undefined);
        await writeFile(
          path.join(scratch, 'failure.txt'),
          String(await evaluate('document.body.innerText').catch((error) => error)),
        );
      }
      assert.equal(
        await evaluate('window.__TAURI_INTERNALS__.invoke === window.__BUILTIN_NATIVE_TRANSPORT__'),
        true,
        'Never replace the native IPC transport',
      );
    } finally {
      await shutdown();
    }
  });
  // Later checks in a file build on earlier state, so stop the chain at the
  // first failure instead of reporting its consequences.
  function check(title, body) {
    return test(title, async (t) => {
      if (failed) return t.skip('an earlier check in this file failed');
      try {
        await body(t);
        await screenshot(`${title.replaceAll(/[^a-z0-9-]/gi, '-')}.png`);
      } catch (error) {
        failed = true;
        await captureFailure().catch(() => undefined);
        throw error;
      }
    });
  }
  const visible = `node => node.getClientRects().length > 0 && !node.closest('[hidden]')`;
  async function until(expression, description, timeout = 60000, probe = evaluate, fnArgs = null) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const startedAt = Date.now();
      lastQuery = {
        expression,
        description,
        deadline,
        startedAt,
        pending: true,
      };
      const sample = Array.isArray(fnArgs)
        ? await probe(`(${sampleDomQuery.toString()})`, [expression, fnArgs])
        : await probe(`(${sampleDomQuery.toString()})(${json(expression)})`);
      lastQuery = {
        expression,
        description,
        deadline,
        startedAt,
        receivedAt: Date.now(),
        ...sample,
      };
      await appendFile(path.join(scratch, 'dom-queries.jsonl'), json(lastQuery) + '\n');
      if (sample.value) return sample.point;
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
    await captureFailure();
    const mediaState = description.includes('reduced-motion')
      ? await evaluate(`({ reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
          controls: [...document.querySelectorAll('[aria-label="设置"]')].map(node => ({
            tag: node.tagName, duration: getComputedStyle(node).transitionDuration,
          })), styles: [...document.styleSheets].map(sheet => sheet.href) })`)
      : null;
    throw new Error(
      `Native surface timeout (${description}): ${expression}${mediaState ? `; observed=${JSON.stringify(mediaState)}` : ''}`,
    );
  }
  function captureFailure() {
    return (failureEvidence ??= (async () => {
      await writeFile(path.join(scratch, 'failure-query.json'), json(lastQuery ?? null, null, 2));
      await Promise.allSettled([
        session.failureProcesses(),
        capabilities().then((value) =>
          writeFile(
            path.join(scratch, 'failure-capabilities.json'),
            json({ at: Date.now(), value }, null, 2),
          ),
        ),
      ]).then(async (results) => {
        await writeFile(
          path.join(scratch, 'failure-capture.json'),
          json(
            results.map((result) =>
              result.status === 'rejected' ? String(result.reason) : result.status,
            ),
            null,
            2,
          ),
        );
      });
    })());
  }
  async function capabilities() {
    return evaluate(`window.__TAURI_INTERNALS__.invoke('workbench_capabilities', {}, {
      headers: {'x-autosar-evaluation': String(window.__AUTOSAR_DESKTOP_EVALUATION__.id)}
    })`);
  }
  async function invoke(command, payload = {}, fingerprint) {
    const current = fingerprint ?? (await capabilities()).fingerprint;
    const started = performance.now();
    const result = await evaluate(`(async () => {
      try { return { ok: true, reply: await window.__TAURI_INTERNALS__.invoke(${json(command)}, ${json({ ...payload, fingerprint: current })}, {
        headers: {'x-autosar-evaluation': String(window.__AUTOSAR_DESKTOP_EVALUATION__.id)}
      }) }; }
      catch (error) { return { ok: false, error }; }
    })()`);
    await ipcLog.writeFile(
      json({
        command,
        payload,
        fingerprint: current,
        durationMs: performance.now() - started,
        ...result,
      }) + '\n',
    );
    if (!result.ok) throw Object.assign(new Error(json(result.error)), { ipc: result.error });
    assert.equal(
      result.reply.inputFingerprint,
      current,
      `${command}: request echo must stay distinct from current capabilities`,
    );
    // Previews go back to the backend as issued; everything else is hydrated and compared.
    return normalizeInvokeReplyValue(command, result.reply);
  }
  async function metrics() {
    const value = await invoke('verification_metrics');
    for (const name of [
      'sourceReads',
      'snapshotBuilds',
      'ruleLoads',
      'grammarLoads',
      'definitionReads',
      'schemaChecks',
      'sourceScans',
    ]) {
      assert.match(
        value[name],
        /^\d+$/,
        `Actual work counter must be an exact decimal string: ${name}`,
      );
    }
    return value;
  }
  async function projection() {
    const view = await invoke('project_projection');
    assert.equal(typeof view.workspaceEpoch, 'string');
    assert.equal(typeof view.definitionFingerprint, 'string');
    return view;
  }
  const clickSelector = createSelectorClick(until, pointer);
  async function click(text, scope = 'document') {
    // Unavailable commands stay focusable with aria-disabled; moving or obscured
    // controls (for example during Disclosure height transitions) must settle before clicking.
    const scoped =
      typeof scope === 'object' && scope !== null && typeof scope.resolver === 'string';
    const point = scoped
      ? await until(
          `((resolveScope, find, stable, settled) => (targetText, ...scopeArgs) =>
            stable(
              () => find(resolveScope(...scopeArgs), targetText),
              document,
              () => settled(resolveScope(...scopeArgs)),
            )
          )(${scope.resolver}, ${findButton.toString()}, ${stableClickPoint.toString()}, ${collapsiblesSettled.toString()})`,
          `actual button ready and stable: ${text}`,
          60000,
          evaluate,
          [text, ...(scope.args ?? [])],
        )
      : await until(
          `((find, stable, settled) => (targetText) =>
            stable(
              () => find(${scope}, targetText),
              document,
              () => settled(${scope}),
            )
          )(${findButton.toString()}, ${stableClickPoint.toString()}, ${collapsiblesSettled.toString()})`,
          `actual button ready and stable: ${text}`,
          60000,
          evaluate,
          [text],
        );
    await pointer(point.x, point.y);
  }
  async function input(target, value) {
    const isStringTarget = typeof target === 'string';
    const targetKind = isStringTarget ? 'selector' : 'field';
    const targetKey = isStringTarget ? target : target.field;
    const description = targetKey;
    const isSelect = await evaluate(probeInputTarget, [targetKind, targetKey, description]);
    if (isSelect) {
      await clickSelector(
        isStringTarget ? target : { resolver: fieldClickPoint, args: [target.field], description },
      );
      await clickSelector({
        resolver: selectOptionClickPoint,
        args: [value],
        description: `select option: ${value}`,
      });
      await until(
        selectPopoverClosed,
        `select popover closed after choosing ${value}`,
        undefined,
        undefined,
        [targetKind, targetKey],
      );
      return;
    }
    await evaluate(setInputTargetValue, [targetKind, targetKey, description, value]);
  }
  const label = (name) => `[aria-label=${json(name)}]`;
  /** A form control named by its visible <label> text (or the label's leading words), as users find it. */
  const field = (name) => ({ field: name });
  async function menu(command) {
    // Global shortcuts leave text fields alone; leave the field as a user would.
    await evaluate(
      `document.activeElement?.closest('input, textarea, select, [role="combobox"]') ? document.activeElement.blur() : null; true`,
    );
    await key('k', { ctrl: true });
    await until(setCommandSearch, 'command search', 60000, evaluate, [command]);
    const point = await until(
      commandClickPoint,
      `actual command ready and stable: ${command}`,
      60000,
      evaluate,
      [command],
    );
    await pointer(point.x, point.y);
  }
  async function choose(_kind, selected, action, observeSelected) {
    // Queue the selected path for `openNativeDialog` in `native-webdriver` builds.
    await evaluate(
      `(window.__AUTSARO_TEST_DIALOG_QUEUE__ = window.__AUTSARO_TEST_DIALOG_QUEUE__ ?? []).push(${json(selected)})`,
    );
    await action();
    assert.equal(
      await observeSelected(),
      selected,
      'Native dialog hook result must match the requested path',
    );
  }
  async function refreshSurface(manifest, sources) {
    assert.equal(
      await evaluate('window.__TAURI_INTERNALS__.invoke === window.__BUILTIN_NATIVE_TRANSPORT__'),
      true,
    );
    const previousBoot = await evaluate('performance.timeOrigin');
    await session.refresh();
    await until(
      `performance.timeOrigin !== ${previousBoot} && Boolean(window.__TAURI_INTERNALS__ && document.querySelector('.start-page'))`,
      'public application reload',
      60000,
      session.evaluateReadiness,
    );
    await evaluate('window.__BUILTIN_NATIVE_TRANSPORT__ = window.__TAURI_INTERNALS__.invoke');
    await until(
      `Boolean([...document.querySelectorAll('.start-page button')].find(node => node.textContent.trim() === '打开工程' && node.getAttribute('aria-disabled') !== 'true'))`,
      'native capabilities restored',
    );
    if (manifest) return openMember(manifest);
    if (!sources) return;
    await importSourcesFromWelcome(sources, 'public source reimport');
    return projection();
  }
  async function importSourcesFromWelcome(sources, description) {
    const pathLines = field('ARXML 路径（每行一份）');
    await menu('导入 ARXML');
    await until(importFormReady, 'ARXML import form ready', undefined, undefined, [
      pathLines.field,
    ]);
    await click('编辑路径文本');
    await until(
      fieldDisclosureSettled,
      'ARXML path text disclosure settled',
      undefined,
      undefined,
      [pathLines.field],
    );
    await input(pathLines, sources.join('\n'));
    await click('导入');
    await until(
      `Boolean(document.querySelector('.document-tabs')) && !document.querySelector('[role=dialog]')`,
      description,
    );
    await awaitImportedSources(sources);
  }
  async function awaitImportedSources(sources) {
    // Both entry points import from the start page. Its first workspace tabs
    // appear only after the open_project reply, so these reads stay strict.
    const expected = [...sources].sort();
    const deadline = Date.now() + 60000;
    do {
      const idle = await evaluate(
        `!document.querySelector('[role=dialog]') && !document.querySelector('[role=status]')?.textContent.startsWith('正在')`,
      );
      if (idle && !(await capabilities()).operation) {
        const view = await projection();
        if (
          JSON.stringify(view.sources.map((source) => source.path).sort()) ===
          JSON.stringify(expected)
        )
          return;
      }
      await new Promise((resolve) => setTimeout(resolve, 75));
    } while (Date.now() < deadline);
    throw new Error(
      'Actual requested source set was not published with import operation completed',
    );
  }
  async function memorySample(stage) {
    const processes = await session.memory();
    assert(
      processes.some((process) => process.workingSet > 0 || process.VmRSS > 0),
      'Actual process resident memory must be observable',
    );
    const sample = { stage, processes };
    await ipcLog.writeFile(json({ memory: sample }) + '\n');
    return sample;
  }
  async function clipboard(expected, scope, action = '复制日志') {
    const text = expected.replaceAll('\r\n', '\n');
    await click(action, scope);
    const deadline = Date.now() + 60000;
    let copied;
    while (Date.now() < deadline) {
      copied = await session.clipboard().catch(() => undefined);
      if (copied === text) return { sha256: sha256(Buffer.from(text)), length: text.length };
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
    assert.equal(copied, text, 'Complete text must reach the isolated native clipboard');
  }
  async function capturedLogs(directory) {
    const files = [];
    async function collect(current) {
      for (const entry of await readdir(current, { withFileTypes: true })) {
        const member = path.join(current, entry.name);
        assert(!entry.isSymbolicLink(), 'Owned verification logs cannot escape through links');
        if (entry.isDirectory()) await collect(member);
        else if (entry.name === 'stdout.log' || entry.name === 'stderr.log') files.push(member);
      }
    }
    await collect(directory);
    const stdout = files.filter((name) => path.basename(name) === 'stdout.log');
    const stderr = files.filter((name) => path.basename(name) === 'stderr.log');
    assert.equal(stdout.length, 1);
    assert.equal(stderr.length, 1);
    return {
      stdout: stdout[0],
      stderr: stderr[0],
      text: (await readFile(stdout[0], 'utf8')) + (await readFile(stderr[0], 'utf8')),
    };
  }
  async function sourceBytes(view) {
    return Promise.all(
      view.sources.map(async (source) => ({
        sourceId: source.sourceId,
        path: source.path,
        bytes: await readFile(source.path),
      })),
    );
  }
  async function unchanged(snapshot) {
    for (const source of snapshot)
      assert.deepEqual(
        await readFile(source.path),
        source.bytes,
        `Preserve original bytes: ${source.path}`,
      );
  }
  function changeSet(view, changes) {
    return {
      workspaceEpoch: view.workspaceEpoch,
      inputFingerprint: view.inputFingerprint,
      definitionFingerprint: view.definitionFingerprint,
      changes,
    };
  }
  function valueChange(field, lexeme, id = field.fieldId) {
    assert(field.writable, `Expected writable descriptor: ${field.definitionId}`);
    return {
      op: 'set-value',
      changeId: id,
      field: { kind: 'existing', fieldId: field.fieldId },
      expected: field.current,
      value: explicit(field.kind, lexeme),
    };
  }
  async function apply(view, changes) {
    const batch = changeSet(view, changes);
    const bytes = await sourceBytes(view);
    const preview = await invoke('prepare_configuration_change', {
      changeSet: batch,
    });
    await unchanged(bytes);
    assert.deepEqual(await projection(), view, 'prepare must not publish even a partial graph');
    const outcome = await invoke('apply_configuration_change', {
      changeSet: batch,
      changeRevision: preview.changeRevision,
    });
    await unchanged(bytes);
    return { preview, outcome, batch };
  }
  async function refuse(command, payload, name, fingerprint) {
    const before = await projection();
    const bytes = await sourceBytes(before);
    await assert.rejects(invoke(command, payload, fingerprint), undefined, name);
    assert.deepEqual(
      await projection(),
      before,
      `${name}: rejection must retain all sources, IDs and current revision`,
    );
    await unchanged(bytes);
  }
  async function save() {
    const before = await projection();
    const bytes = await sourceBytes(before);
    const preview = await invoke('preview_save_project');
    await unchanged(bytes);
    const outcome = await invoke('save_project', {
      revision: preview.revision,
    });
    for (const file of preview.files) {
      if (file.after !== null)
        assert.deepEqual(
          await readFile(file.path),
          Buffer.from(file.after),
          `Saved bytes match actual preview: ${file.path}`,
        );
    }
    assert.equal((await projection()).dirty, false);
    return { preview, outcome };
  }
  function fieldBy(view, suffix) {
    const found = view.fields.find((field) => field.definitionId.endsWith(suffix));
    assert(found, `Actual backend descriptor missing: ${suffix}`);
    return found;
  }
  async function create(name, { initAppScaffold = true } = {}) {
    await menu('新建工程');
    const projectName = field('工程名称');
    await until(fieldPresent, 'new project entry', undefined, undefined, [projectName.field]);
    await input(projectName, name);
    const directory = path.join(scratch, 'projects', name);
    await mkdir(directory);
    await choose(
      'directory',
      directory,
      () => click('选择', "document.querySelector('.start-page')"),
      async () => {
        await until(
          `document.querySelector(${json(label('新工程目录'))})?.value === ${json(directory)}`,
          'native directory result',
        );
        return evaluate(`document.querySelector(${json(label('新工程目录'))}).value`);
      },
    );
    assert.equal(
      await evaluate(
        `document.querySelector('[data-testid="new-project-init-scaffold"]')?.checked`,
      ),
      true,
      'New project form initializes user application scaffold by default',
    );
    if (!initAppScaffold) {
      await clickSelector('[data-testid="new-project-init-scaffold"]');
      await until(
        `document.querySelector('[data-testid="new-project-init-scaffold"]')?.checked === false`,
        'init app scaffold checkbox unchecked',
      );
    }
    await click('预览工程文件');
    await until(`Boolean(${dialogNamed('确认新建工程')})`, 'original template preview');
    assert.deepEqual(await readdir(directory), [], 'Template preview must not create source files');
    await click('确认创建');
    await until(
      `Boolean(document.querySelector('.document-tabs')) && !document.querySelector('[role=dialog]')`,
      'created workbench',
    );
    const manifest = path.join(directory, `${name}.autra`);
    const saved = JSON.parse(await readFile(manifest, 'utf8'));
    assert.equal(saved.name, name);
    assert.deepEqual(saved.acceptedExtensionDefinitions, []);
    if (initAppScaffold) {
      assert.equal(saved.applicationInputs.length, 1);
      assert.equal(saved.applicationInputs[0].producerSlot, SLOT);
      await access(path.join(directory, saved.applicationInputs[0].path));
    } else {
      assert.deepEqual(saved.applicationInputs, []);
    }
    await access(path.join(directory, '.gitignore'));
    // A new project lands on architecture overview with the project tree collapsed by default
    // (Wave 2A-1), and switching to configuration auto-expands the grouped object tree.
    await until(
      `[...document.querySelectorAll('.document-tabs [role=tab][aria-selected=true]')].some(node => node.textContent.trim() === '架构全景') && Boolean(document.querySelector('[data-testid="architecture-canvas"]'))`,
      'architecture landing',
    );
    await until(
      `document.querySelector('[data-testid="layout-toggle-left"]')?.getAttribute('aria-pressed') === 'false'`,
      'project tree collapsed by default on architecture overview',
    );
    await click('配置对象', "document.querySelector('.document-tabs')");
    await until(
      `Boolean(document.querySelector('aside[aria-label="工程树"]:not([hidden]) [role=treeitem][aria-level="1"]'))`,
      'grouped object tree expanded on configuration view',
    );
    const groups = await evaluate(
      `[...document.querySelectorAll('[role=treeitem][aria-level="1"]')].map(node => node.getAttribute('aria-label'))`,
    );
    assert.equal(groups[0], 'BSW 模块', groups.join(', '));
    assert(!groups.includes('Application') && !groups.includes('Configuration'), groups.join(', '));
    // The new project starts its automatic standard inspection; later
    // operations would otherwise make that inspection stale.
    await awaitStandardInspectionReady();
    const view = await projection();
    assert.equal(view.projectPath, manifest);
    return { directory, manifest, view };
  }
  async function awaitProjectSurfaceReady(timeout) {
    await until(
      `!document.querySelector('[role=status]')?.textContent.startsWith('正在') && (!document.querySelector('[aria-label="标准输入工作区"]') || !document.querySelector('[aria-label="标准输入工作区"] .integration-fields label:first-child input') || Boolean(document.querySelector('[aria-label="标准输入工作区"] .integration-fields label:first-child input:not(:disabled)')))`,
      'actual opened project and automatic inspection operation completed',
      timeout,
    );
    await until(
      `(async () => !(await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).operation)()`,
      'actual project automatic inspection backend operation completed',
      timeout,
    );
  }
  async function awaitStandardInspectionReady(timeout) {
    // Projects open on configuration; the standard input editor is one tab away. An import
    // replaces the tabs only when it publishes, so wait for the new tab before choosing it.
    await until(
      `Boolean(document.querySelector('[aria-label="标准输入工作区"]')) || [...document.querySelectorAll('.document-tabs [role=tab]')].some(node => node.textContent.trim() === '标准输入')`,
      'standard input document available',
      timeout,
    );
    if (!(await evaluate(`Boolean(document.querySelector('[aria-label="标准输入工作区"]'))`)))
      await click('标准输入', "document.querySelector('.document-tabs')");
    await until(
      `(${standardInspectionReady.toString()})(document)`,
      'automatic standard inspection result published and editor ready',
      timeout,
    );
    await awaitProjectSurfaceReady(timeout);
  }
  async function openMember(manifest) {
    let view;
    await choose(
      'file',
      manifest,
      () => menu('打开工程'),
      async () => {
        await until(
          `!document.querySelector('[role=dialog]') && Boolean(document.querySelector('.document-tabs'))`,
          'member project opened',
        );
        const deadline = Date.now() + 60000;
        do {
          view = await sampleProjection(projection);
          if (view?.projectPath === manifest) break;
          await new Promise((resolve) => setTimeout(resolve, 75));
        } while (Date.now() < deadline);
        await awaitProjectSurfaceReady();
        view = await projection();
        return view.projectPath;
      },
    );
    assert.equal(view.projectPath, manifest);
    return view;
  }
  /** Ensures the left project tree is expanded before interacting with tree tabs/items. */
  async function ensureProjectTreeOpen() {
    const isCollapsed = await evaluate(
      `document.querySelector('[data-testid="layout-toggle-left"]')?.getAttribute('aria-pressed') !== 'true'`,
    );
    if (isCollapsed) {
      await clickSelector('[data-testid="layout-toggle-left"]');
    }
    await until(
      `Boolean(document.querySelector('aside[aria-label="工程树"]:not([hidden]):not([aria-hidden="true"])'))`,
      'project tree expanded',
    );
  }
  /**
   * Chooses an object as users do: in the project tree, or for objects the tree does not show
   * (packages) in the “全部对象” view; the configuration document then shows its container view.
   */
  async function selectObject(objectId) {
    if (
      await evaluate(
        `document.querySelector('[data-testid="layout-toggle-left"]')?.getAttribute('aria-pressed') !== 'true'`,
      )
    ) {
      const hasConfigTab = await evaluate(
        `[...document.querySelectorAll('.document-tabs [role=tab]')].some(node => node.textContent.trim() === '配置对象')`,
      );
      if (hasConfigTab) {
        await click('配置对象', "document.querySelector('.document-tabs')");
      }
      await ensureProjectTreeOpen();
    }
    await click('对象', "document.querySelector('[aria-label=" + json('工程树视图') + "]')");
    await input(label('搜索工程树名称、路径、定义、值'), '');
    if (!(await evaluate(treeObjectVisible, [objectId]))) {
      const object = (await projection()).objects.find((object) => object.objectId === objectId);
      assert(object, 'The requested object must belong to the current projection');
      if (object.kind === 'AR-PACKAGE') {
        await click('打开配置对象文档');
        await configurationView('全部对象');
        await input(label('搜索对象表名称、路径、定义、值'), '');
      } else {
        // A viewport row can be absent without being absent from the logical tree.
        await input(label('搜索工程树名称、路径、定义、值'), object.path);
        await until(
          treeObjectVisible,
          'requested object appears in the searched tree',
          undefined,
          undefined,
          [objectId],
        );
      }
    }
    await clickSelector({
      resolver: objectRowClickPoint,
      args: [objectId],
      description: `object row: ${objectId}`,
    });
    await until(objectFocusSettled, 'object focus', undefined, undefined, [objectId]);
    if (!(await evaluate(`Boolean(document.querySelector('[role=dialog],[role=alertdialog]'))`))) {
      await configurationView('容器');
      await until(
        containerObjectFocused,
        'container view focused on object',
        undefined,
        undefined,
        [objectId],
      );
      await input(label('搜索工程树名称、路径、定义、值'), '');
    }
  }
  /** Switches the configuration document between “容器” and “全部对象”. */
  async function configurationView(name) {
    await click(name, "document.querySelector('[aria-label=" + json('配置视图') + "]')");
  }
  async function sourceSurface(view) {
    await ensureProjectTreeOpen();
    await click('文件', "document.querySelector('[aria-label=" + json('工程树视图') + "]')");
    const source = view.sources[0];
    await click(
      path.basename(source.path),
      "document.querySelector('aside[aria-label=" + json('工程树') + "]')",
    );
    await until(
      `Boolean(document.querySelector('[aria-label="完整源原文"]'))`,
      'real source document',
    );
    const actual = await invoke('read_project_source', {
      sourceId: source.sourceId,
    });
    assert.deepEqual(Buffer.from(actual), await readFile(source.path));
    const actualLines = splitSourceLines(actual);
    await until(
      `(${virtualCodeWindowMatches.toString()})(document, ${json(actualLines)})`,
      'virtual code viewer renders exact source lines',
    );
    const rendered = await evaluate(`(${readVirtualCodeWindow.toString()})(document)`);
    assert.equal(rendered.meta, `${actualLines.length} 行`);
    assert(rendered.rows.length > 0, 'Virtual code viewer must render visible lines');
    for (const row of rendered.rows) {
      assert.equal(
        row.text,
        actualLines[row.line - 1],
        `Rendered virtual line ${row.line} must match raw source`,
      );
    }
    if (view.sources.length > 1) {
      const otherDocuments = await evaluate(
        `[...document.querySelectorAll('.document-tabs button[aria-label^="关闭 "]')].map(node => node.getAttribute('aria-label')).filter(name => name !== ${json(`关闭 ${path.basename(source.path)}`)})`,
      );
      for (const name of otherDocuments)
        await click(name, "document.querySelector('.document-tabs')");
      await until(
        `document.querySelectorAll('.document-tabs [role=tab]').length === 1 && document.querySelector('.document-tabs [role=tab][aria-selected=true]')?.textContent === ${json(path.basename(source.path))}`,
        'source A is the sole existing fallback document before opening B',
      );
      const second = view.sources[1];
      const secondText = await invoke('read_project_source', {
        sourceId: second.sourceId,
      });
      assert.notEqual(secondText, actual, 'Raw fallback requires two genuinely different sources');
      const secondLines = splitSourceLines(secondText);
      await click(
        path.basename(second.path),
        "document.querySelector('aside[aria-label=" + json('工程树') + "]')",
      );
      await until(
        `(${virtualCodeWindowMatches.toString()})(document, ${json(secondLines)})`,
        'second raw source content',
      );
      await click(`关闭 ${path.basename(second.path)}`, "document.querySelector('.document-tabs')");
      await until(
        `document.querySelector('.document-tabs [role=tab][aria-selected=true]')?.textContent === ${json(path.basename(source.path))} && (${virtualCodeWindowMatches.toString()})(document, ${json(actualLines)})`,
        'closed active source restores actual fallback bytes and tab header',
      );
      await clipboard(
        actual,
        'document.querySelector(\'[data-testid="virtual-code-viewer"]\')',
        '复制完整内容',
      );
      await screenshot('source-fallback-raw-A.png');
    }
    await click(
      path.basename(source.path),
      "document.querySelector('aside[aria-label=" + json('工程树') + "]')",
    );
    assert.equal(
      await evaluate(
        `[...document.querySelectorAll('.document-tabs [role=tab]')].filter(node => node.textContent === ${json(path.basename(source.path))}).length`,
      ),
      1,
      'Source tab must be reused',
    );
    await click('对象', "document.querySelector('[aria-label=" + json('工程树视图') + "]')");
    await click('打开配置对象文档');
  }
  async function exportSource(name) {
    const output = path.join(scratch, 'deliveries', name);
    const payload = { outputDirectory: output, handoff: true };
    const before = await projection();
    const preview = await invoke('preview_ecu_project', payload);
    await assert.rejects(access(output), { code: 'ENOENT' });
    assert.deepEqual(await projection(), before);
    await invoke('generate_ecu_project', {
      ...payload,
      revision: preview.revision,
    });
    for (const file of preview.files) {
      if (file.after !== null)
        assert.deepEqual(
          await readFile(path.join(output, file.path)),
          Buffer.from(file.after),
          `Installed exact prepared source: ${file.path}`,
        );
    }
    const handoff = JSON.parse(await readFile(path.join(output, 'meta/handoff.json'), 'utf8'));
    assert.equal(handoff.format, 'autosar-workbench-handoff-v5');
    assert.deepEqual(handoff.resourceIdentities.ruleSetIdentity, before.ruleSetIdentity);
    assert.deepEqual(handoff.resourceIdentities.requiredExtensionDefinitions, []);
    await access(path.join(output, 'CMakeLists.txt'));
    const deliveredFiles = (await packageBytes(output)).map((entry) =>
      path.relative(output, entry.path).replaceAll('\\', '/'),
    );
    for (const forbidden of [
      'AUTOSAR_00053.xsd',
      'catalog.json',
      '.exe',
      'node_modules',
      'target/debug',
    ]) {
      assert(
        !deliveredFiles.some((file) => file.includes(forbidden)),
        `Configuration delivery contains development dependency: ${forbidden}`,
      );
    }
    const target = JSON.parse(await readFile(path.join(output, 'target.json'), 'utf8'));
    const packageEvidence = {
      name,
      directory: output,
      profile: target.profile,
      target: target.target,
      source: 'passed',
      build: 'not_run',
      behavior: 'not_run',
      identity: before.ruleSetIdentity,
      inputs: await invoke('workspace_view'),
    };
    return packageEvidence;
  }
  async function packageBytes(directory) {
    const entries = [];
    async function walk(current) {
      for (const entry of await readdir(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else {
          entries.push({ path: full, bytes: await readFile(full) });
        }
      }
    }
    await walk(directory);
    entries.sort((left, right) => left.path.localeCompare(right.path));
    return entries;
  }
  // Hand-authored multi-module ARXML imported through the public import dialog.
  async function importAuthoredInputs() {
    const authored = await createBuiltinInputs(scratch);
    await importSourcesFromWelcome(authored.sources, 'authored multi-module import');
    return authored;
  }
  let initialCapabilities;
  try {
    await until(
      `Boolean(window.__TAURI_INTERNALS__ && document.querySelector('button'))`,
      'native startup',
      60000,
      session.evaluateReadiness,
    );
    initialCapabilities = await capabilities();
    // Keep the Chinese assertions deterministic on every host locale.
    const startupBoot = await evaluate('performance.timeOrigin');
    await invoke('configure_language', { language: 'zh-CN' });
    await session.refresh();
    await until(
      `performance.timeOrigin !== ${startupBoot} && Boolean(window.__TAURI_INTERNALS__ && document.querySelector('[aria-label="设置"]'))`,
      'explicit Chinese native startup',
      60000,
      session.evaluateReadiness,
    );
    await evaluate(`window.__BUILTIN_NATIVE_TRANSPORT__ = window.__TAURI_INTERNALS__.invoke`);
    await resize(1480, 920);
  } catch (error) {
    await session.diagnoseStartup(error).catch(() => undefined);
    await screenshot('startup-failure.png').catch(() => undefined);
    await shutdown();
    throw error;
  }
  return {
    check,
    initialCapabilities,
    evaluate,
    screenshot,
    resize,
    key,
    sendWindowsKey: session.sendWindowsKey,
    media,
    scratch,
    platform,
    visible,
    until,
    capabilities,
    invoke,
    metrics,
    projection,
    click,
    clickSelector,
    input,
    label,
    field,
    menu,
    choose,
    refreshSurface,
    awaitImportedSources,
    memorySample,
    clipboard,
    capturedLogs,
    sourceBytes,
    unchanged,
    changeSet,
    valueChange,
    apply,
    refuse,
    save,
    fieldBy,
    create,
    awaitProjectSurfaceReady,
    awaitStandardInspectionReady,
    openMember,
    selectObject,
    configurationView,
    sourceSurface,
    exportSource,
    packageBytes,
    importAuthoredInputs,
  };
}
