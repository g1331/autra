import assert from 'node:assert/strict';
import { openWorkbench } from './support/workbench.mjs';

const { check, evaluate, until, click, key, platform, sendWindowsKeys } =
  await openWorkbench('shortcuts');

check('quick-open-and-browser-accelerators', async () => {
  const send = (value, modifiers = {}) =>
    platform === 'windows'
      ? sendWindowsKeys(
          `${modifiers.ctrl ? '^' : ''}${modifiers.shift ? '+' : ''}${{ Escape: '{ESC}', F5: '{F5}' }[value] ?? value}`,
        )
      : key(value, modifiers);
  const boot = await evaluate('performance.timeOrigin');
  const palette = 'document.querySelector(\'[data-testid="command-palette"]\')';
  if (platform === 'windows') {
    // Give the WebView child focus before sending keys through the active HWND.
    await click('搜索命令');
    await until(`${palette}?.dataset.paletteMode === 'commands'`, 'command launcher opens');
    await key('Escape');
    await until(`!${palette} && document.hasFocus()`, 'WebView holds keyboard focus');
    await evaluate(
      "window.addEventListener('keydown', (event) => { window.__shortcutKey = event.code; }, { once: true, capture: true }); true",
    );
    await sendWindowsKeys('q');
    await until("window.__shortcutKey === 'KeyQ'", 'Windows input reaches the focused WebView');
  }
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
