import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { dialogNamed, json, openWorkbench } from './support/workbench.mjs';

const {
  check,
  initialCapabilities,
  evaluate,
  screenshot,
  resize,
  key,
  platform,
  sendWindowsKeys,
  pointer,
  media,
  scratch,
  until,
  capabilities,
  projection,
  click,
  input,
  label,
  menu,
  clipboard,
  capturedLogs,
  sourceBytes,
  unchanged,
  fieldBy,
  selectObject,
  importAuthoredInputs,
} = await openWorkbench('startup-and-shell');

check('startup-boundary-and-settings', async () => {
  assert.equal(
    initialCapabilities.settingsError,
    null,
    'Clean startup must load without settings error',
  );
  const saved = JSON.parse(
    await readFile(path.join(scratch, 'app-config', 'settings.json'), 'utf8'),
  );
  assert.equal(saved.language, 'zh-CN', 'Settings are saved to the private configuration');
  assert.equal(saved.executionTools ?? null, null, 'Fresh settings do not store execution tools');

  const requests = (await readFile(path.join(scratch, 'webdriver.jsonl'), 'utf8'))
    .trim()
    .split('\n')
    .map(JSON.parse);
  const startupProbes = requests.filter(
    (request) =>
      request.phase === 'completed' &&
      request.probe?.value === true &&
      request.script?.includes('Boolean(window.__TAURI_INTERNALS__'),
  );
  assert(
    startupProbes.some((request) => !request.script.includes('performance.timeOrigin !==')),
    'Initial application readiness was observed',
  );
  assert(
    startupProbes.some((request) => request.script.includes('performance.timeOrigin !==')),
    'Reloaded application readiness was observed',
  );
  assert(
    startupProbes.every((request) => request.route === '/session/execute/sync'),
    'Navigation readiness must not depend on an async callback in the departing document',
  );

  const location = await evaluate(
    `({protocol: location.protocol, hostname: location.hostname, port: location.port})`,
  );
  assert(
    (location.protocol === 'tauri:' && location.hostname === 'localhost') ||
      (['http:', 'https:'].includes(location.protocol) && location.hostname === 'tauri.localhost'),
    `The frontend is packaged into the application: ${JSON.stringify(location)}`,
  );
  assert.equal(location.port, '');
  const caps = await capabilities();
  assert.equal(caps.ruleError, null);
  assert(caps.ruleSetIdentity?.sha256 && caps.ruleCoverage.length > 0);
  assert.equal(
    caps.configuredExecutionTools,
    null,
    'Fresh settings do not pre-configure execution tools',
  );
  assert(!(await evaluate(`Boolean(${dialogNamed('设置')})`)), 'No resource setup gate');
  assert.equal(
    await evaluate(
      `Boolean(document.querySelector('[data-testid="app-shell"]') && document.querySelector('[data-testid="workbench-statusbar"]') && document.querySelector('[data-testid="welcome-window"]'))`,
    ),
    true,
    'Core shell and welcome window landmarks are mounted on startup',
  );
});

check('quick-open-and-browser-accelerators', async () => {
  const send = (value, modifiers = {}) =>
    platform === 'windows'
      ? sendWindowsKeys(
          `${modifiers.ctrl ? '^' : ''}${modifiers.shift ? '+' : ''}${{ Escape: '{ESC}', F5: '{F5}' }[value] ?? value}`,
        )
      : key(value, modifiers);
  const boot = await evaluate('performance.timeOrigin');
  const palette = 'document.querySelector(\'[data-testid="command-palette"]\')';
  await send('p', { ctrl: true });
  await until(`${palette}?.dataset.paletteMode === 'quick-open'`, 'Ctrl+P opens Quick Open');
  await send('p', { ctrl: true, shift: true });
  await until(`${palette}?.dataset.paletteMode === 'commands'`, 'Ctrl+Shift+P switches palette');
  await send('p', { ctrl: true });
  await until(`${palette}?.dataset.paletteMode === 'quick-open'`, 'Ctrl+P restores Quick Open');

  const query = `${palette}?.querySelector('input')`;
  await until(`document.activeElement === ${query}`, 'Quick Open text field focused');
  await send('a');
  await until(`${query}?.value === 'a'`, 'typed query');
  await send('a', { ctrl: true });
  await until(`${query}?.selectionStart === 0 && ${query}?.selectionEnd === 1`, 'select all');
  await send('c', { ctrl: true });
  await send('x', { ctrl: true });
  await until(`${query}?.value === ''`, 'cut query');
  await send('v', { ctrl: true });
  await until(`${query}?.value === 'a'`, 'paste query');
  if (platform === 'windows') {
    await send('z', { ctrl: true });
    await until(`${query}?.value === ''`, 'undo paste');
    await send('y', { ctrl: true });
    await until(`${query}?.value === 'a'`, 'redo paste');
  }
  await send('Escape');
  await until(`!${palette}`, 'palette closes');
  await send('r', { ctrl: true });
  await send('F5');
  assert.equal(await evaluate('performance.timeOrigin'), boot, 'browser shortcuts do not reload');
});

check('themes-language-settings-and-shortcuts', async () => {
  await importAuthoredInputs();
  await until(
    `Boolean(document.querySelector('[data-testid="context-toolbar"]') && document.querySelector('[data-testid="central-workspace"]') && document.querySelector('[data-testid="breadcrumb-bar"]') && document.querySelector('[data-testid="stage-pipeline"]') && document.querySelector('[data-testid="architecture-canvas"]'))`,
    'new shell workspace and living architecture landmarks after import',
  );
  assert.equal(
    await evaluate(`Boolean(document.querySelector('[data-testid="auxiliary-drawer"]'))`),
    false,
    'Centered dual-column shell keeps auxiliary drawer collapsed by default',
  );

  const view = await projection();
  const maskField = fieldBy(view, '/OsEventMask');
  await selectObject(maskField.objectId);
  const draftValue = '18446744073709551614';
  const draftSelector = `[data-field-id=${json(maskField.fieldId)}]`;
  const originalDraftValue = await evaluate(`document.querySelector(${json(draftSelector)}).value`);
  await input(draftSelector, draftValue);

  await resize(1280, 800);
  await click('设置');
  await until(`Boolean(${dialogNamed('设置')})`, 'settings dialog');
  for (const theme of ['light', 'dark', 'system']) {
    await click('外观', "document.querySelector('[role=dialog]')");
    await input(label('主题'), theme);
    await click('保存外观', "document.querySelector('[role=dialog]')");
    await until(
      `(async()=> (await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).appearance === ${json(theme)})()`,
      `persisted theme ${theme}`,
    );
    assert.equal(
      (await projection()).workspaceEpoch,
      view.workspaceEpoch,
      'Appearance cannot rebuild the workspace',
    );
  }

  for (const scheme of ['dark', 'light']) {
    const reduceMotion = scheme === 'dark';
    await media(scheme, reduceMotion);
    await until(
      `window.matchMedia('(prefers-color-scheme: dark)').matches === ${scheme === 'dark'} && window.matchMedia('(prefers-reduced-motion: reduce)').matches === ${reduceMotion}`,
      'actual native system media change',
    );
    await until(
      `document.documentElement.dataset.theme === ${json(scheme)}`,
      'system theme event updates actual workbench',
    );
    if (reduceMotion) {
      await until(
        `getComputedStyle(document.querySelector('[aria-label="设置"]')).transitionDuration.split(',').every(value => parseFloat(value) === 0)`,
        'reduced-motion styles update after the native preference event',
      );
    }
    assert.equal(
      (await capabilities()).appearance,
      'system',
      'System events cannot rewrite the saved appearance preference',
    );
    assert.equal(
      await evaluate(`document.querySelector(${json(draftSelector)}).value`),
      draftValue,
    );
  }

  // Category save isolation: saving appearance does not save unsaved execution-tool edits.
  await click('执行工具', "document.querySelector('[role=dialog]')");
  const beforeCategorySave = await capabilities();
  await input(label('编译器'), path.join(scratch, 'must-not-be-saved'));
  await click('外观', "document.querySelector('[role=dialog]')");
  await input(label('主题'), 'light');
  await click('保存外观', "document.querySelector('[role=dialog]')");
  await until(
    `(async()=> (await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).appearance === 'light')()`,
    'category save',
  );
  const afterCategorySave = await capabilities();
  assert.deepEqual(
    afterCategorySave.configuredExecutionTools,
    beforeCategorySave.configuredExecutionTools,
    'Saving appearance must not persist another category draft',
  );
  assert.deepEqual(
    afterCategorySave.executionTools,
    beforeCategorySave.executionTools,
    'Saving appearance must not change effective execution tools',
  );

  // Language switch en <-> zh-CN preserves workspace revision, diagnostics and editor draft.
  const beforeLangCaps = await capabilities();
  await click('外观', "document.querySelector('[role=dialog]')");
  await input(label('界面语言'), 'en');
  await until(`document.documentElement.lang === 'en'`, 'English settings');
  await click('Save language', "document.querySelector('[role=dialog]')");
  await until(
    `(async()=> (await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).language === 'en')()`,
    'Saved English preference',
  );
  await until(
    `Boolean([...document.querySelectorAll('[role=dialog] button.primary-button')].find(button => !button.disabled && button.getAttribute('aria-busy') === 'false'))`,
    'English language save completed',
  );
  await key('Escape');
  await until(`!document.querySelector('[role=dialog]')`, 'English settings close');
  assert.equal((await capabilities()).fingerprint, beforeLangCaps.fingerprint);
  assert.equal(await evaluate(`document.querySelector(${json(draftSelector)}).value`), draftValue);
  await screenshot('language-english-saved.png');

  await click('Settings');
  await click('Appearance', "document.querySelector('[role=dialog]')");
  await input(label('Interface language'), 'zh-CN');
  await until(`document.documentElement.lang === 'zh-CN'`, 'Chinese settings');
  await click('保存语言', "document.querySelector('[role=dialog]')");
  await until(
    `(async()=> (await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).language === 'zh-CN')()`,
    'Saved Chinese preference',
  );
  await until(
    `Boolean([...document.querySelectorAll('[role=dialog] button.primary-button')].find(button => !button.disabled && button.getAttribute('aria-busy') === 'false'))`,
    'Chinese language save completed',
  );
  await key('Escape');
  await until(`!document.querySelector('[role=dialog]')`, 'Chinese settings close');
  assert.equal((await capabilities()).fingerprint, beforeLangCaps.fingerprint);
  assert.equal(await evaluate(`document.querySelector(${json(draftSelector)}).value`), draftValue);
  await click('还原更改');
  await until(
    `document.querySelector(${json(draftSelector)}).value === ${json(originalDraftValue)}`,
    'unapplied draft reverted before next scenario',
  );
  await resize(1480, 920);
});

check('owned-process-failure-and-cancel-fence', async () => {
  // Zero-GCC desktop E2E: verification_owned_failure runs Python only; compiler/objdump/git
  // fall back to AUTOSAR_PYTHON when GCC is absent from the runner.
  const python = process.env.AUTOSAR_PYTHON;
  assert.equal(typeof python, 'string', 'AUTOSAR_PYTHON must be set for owned execution checks');
  assert(path.isAbsolute(python));
  await access(python);
  const tools = {
    compiler: process.env.AUTOSAR_CC || python,
    objdump: process.env.AUTOSAR_OBJDUMP || python,
    git: process.env.AUTOSAR_GIT || python,
    python,
  };

  await click('设置');
  await click('执行工具', "document.querySelector('[role=dialog]')");
  for (const [name, field] of [
    ['compiler', '编译器'],
    ['objdump', 'Objdump'],
    ['git', 'Git'],
    ['python', 'Python 解释器'],
  ]) {
    await input(label(field), tools[name]);
  }
  await click('保存执行工具', "document.querySelector('[role=dialog]')");
  await until(
    `(async()=>!(await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).toolError)()`,
    'declared tools accepted',
  );
  await click('取消', "document.querySelector('[role=dialog]')");
  await until(`!document.querySelector('[role=dialog]')`, 'execution settings closed');

  const temporary = path.join(scratch, 'app-temp');
  const beforeDirs = new Set(await readdir(temporary));
  await menu('验证：受管长日志失败');
  await until(
    `document.querySelector('.notice-toast[role=alert], .notice[role=alert]')?.textContent.includes('退出码 23') && !(document.querySelector('.context-toolbar [role=status]'))`,
    'genuine retained nonzero failure',
  );
  const directories = (await readdir(temporary)).filter(
    (name) => !beforeDirs.has(name) && name.startsWith('autosar-owned-verification-'),
  );
  assert.equal(directories.length, 1);
  const actualNotice = await evaluate(
    `document.querySelector('.notice-toast[role=alert], .notice[role=alert]').textContent`,
  );
  assert(
    actualNotice.includes(' · Exited · 退出码 23 · 子进程已回收：false'),
    'The childless probe must retain its actual Exited/23 result',
  );
  if (await evaluate(`Boolean(document.querySelector('.notice-toast-close'))`)) {
    await click('关闭提示', "document.querySelector('.notice-toast')");
    await until(`!document.querySelector('.notice-toast')`, 'notice toast dismissed');
  }
  const actual = await capturedLogs(path.join(temporary, directories[0]));
  const lines = actual.text.replaceAll('\r\n', '\n').trimEnd().split('\n');
  assert.equal(lines.length, 20001);
  assert.equal(lines[0], `Owned failure detail 000000: ${'x'.repeat(100)}`);
  assert.equal(lines[20000], 'Deliberate native acceptance failure');
  const tail = actual.text.slice(-12000);
  const owned = `([...document.querySelectorAll('.owned-log')].find(node => node.querySelector('pre')?.textContent === ${json(tail)}))`;
  const trigger = await evaluate(`(() => {
    const node = ${owned};
    if (!node) throw new Error('Actual owned failure log is missing from native UI');
    const trigger = node.closest('.disclosure')?.querySelector('.disclosure-trigger');
    if (!trigger) throw new Error('Disclosure trigger for the owned failure log is missing');
    trigger.scrollIntoView({ block: 'nearest' });
    const box = trigger.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  })()`);
  await pointer(trigger.x, trigger.y);
  await until(
    `(() => {
      const log = ${owned};
      const disclosure = log?.closest('.disclosure');
      const panel = log?.closest('.collapsible-grid');
      if (disclosure?.dataset.open !== 'true' || !panel || panel.hasAttribute('inert')) return false;
      const inner = panel.querySelector('.collapsible-grid-inner');
      if (!inner || inner.scrollHeight <= 8) return false;
      if (Math.abs(inner.getBoundingClientRect().height - inner.scrollHeight) > 1) return false;
      const btn = [...log.querySelectorAll('button')].find(
        (el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() === '复制日志',
      );
      if (!btn) return false;
      btn.scrollIntoView({ block: 'nearest' });
      const box = btn.getBoundingClientRect();
      if (box.width <= 4 || box.height <= 4) return false;
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return Boolean(hit && btn.contains(hit));
    })()`,
    'actual owned failure details opened and settled',
  );
  await clipboard(actual.text, owned);

  // Cancel + late-reply fence.
  const before = await projection();
  const bytes = await sourceBytes(before);
  const completedOwnedLogs = `[...document.querySelectorAll('.tool-content .disclosure')].filter(node => node.querySelector('.disclosure-label')?.textContent?.trim() === '受管失败验证 · 失败' && node.querySelector('pre')?.textContent.includes('Owned failure detail ')).length`;
  const completed = await evaluate(completedOwnedLogs);
  assert.equal(completed, 1);

  await menu('验证：受管取消');
  await until(
    `(async()=> (await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).operation?.stage?.key === 'backend.operation.owned_verification_failure')()`,
    'real delayed owned operation active',
  );
  await key('4', { alt: true });
  await until(
    `Boolean(document.querySelector('[role=region][aria-label="构建"]'))`,
    'non-destructive tools remain available during owned execution',
  );
  await click('取消操作', "document.querySelector('.context-toolbar')");
  await until(
    `(async()=>!(await window.__TAURI_INTERNALS__.invoke('workbench_capabilities')).operation)()`,
    'owned process closure acknowledged',
  );
  await new Promise((resolve) => setTimeout(resolve, 5100));
  assert.equal((await capabilities()).operation, null);
  const after = await projection();
  assert.equal(after.workspaceEpoch, before.workspaceEpoch);
  assert.deepEqual(after.sources, before.sources);
  await unchanged(bytes);
  await click('操作日志', "document.querySelector('[aria-label=" + json('底部工具窗口') + "]')");
  assert.equal(
    await evaluate(completedOwnedLogs),
    completed,
    'Cancelled/late owned replies must not publish another returned owned result',
  );
});
