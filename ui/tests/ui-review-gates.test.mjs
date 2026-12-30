// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { expandFixtureMatrix } from './fixtures/ui-states/registry.mjs';
import { createMockIpcDispatcher } from './fixtures/ui-states/mock-ipc-bridge.mjs';
import { assertGatewayRow } from './ui-review/interactions.mjs';
import { checkRecheck, requireChannels, requireTools } from './fixtures/ui-states/review-gates.mjs';
import { runScenario } from './ui-review/runner.mjs';
import os from 'node:os';

const matrix = expandFixtureMatrix();
const states = [
  'settings-appearance',
  'execution-tools',
  'execution-running',
  'lin-channel-picker',
  'arch-instance-picker',
  'help',
  'application-preview',
  'change-preview',
  'connection-preview',
  'can-remove-blocked',
  'gateway-com-owned',
  'create-gateway-pdur',
  'create-gateway-com',
  'external-file-conflict',
  'large-delivery',
  'large-project-preview',
];
test.each(states)('%s has a real entry in every theme, language and viewport', (state) => {
  const entries = matrix.filter((e) => e.fixture.state === state);
  expect(entries).toHaveLength(8);
  for (const theme of ['dark', 'light'])
    for (const language of ['zh-CN', 'en'])
      for (const [width, height] of [
        [1080, 720],
        [1440, 900],
      ]) {
        const entry = entries.find(
          ({ baseline: b }) =>
            b.theme === theme &&
            b.language === language &&
            b.viewport.width === width &&
            b.viewport.height === height,
        );
        expect(entry?.fixture.navigate).toBeTypeOf('function');
        if (state !== 'execution-running')
          expect(entry?.fixture.afterCapture).toBeTypeOf('function');
      }
});

function session(state) {
  const { fixture, baseline } = matrix.find((e) => e.fixture.state === state);
  return fixture.buildSession(baseline);
}
test.each(['execution-tools', 'execution-running'])(
  'G3 %s rejects missing executionTools and incomplete paths',
  (state) => {
    const config = session(state);
    expect(() => requireTools(config)).not.toThrow();
    delete config.capabilities.executionTools.git;
    expect(() => requireTools(config)).toThrow(/executionTools.git/);
    delete config.capabilities.executionTools;
    expect(() => requireTools(config)).toThrow(/executionTools/);
  },
);
test('G4 rejects missing, single and duplicate LIN choices', () => {
  const config = session('lin-channel-picker');
  const [first, second] = requireChannels(config);
  expect(second.frames.length).toBeGreaterThan(0);
  expect(second.schedules[0].entries[0].frameRef).toBe(second.frames[0].path);
  for (const channels of [undefined, [first], [first, first]]) {
    expect(() => requireChannels({ linProjection: { channels } })).toThrow(/distinct LIN/);
  }
});
// Run the production scenario exception boundary. Only Playwright is substituted.
async function expectFailure(state, controls, message, overrides = {}) {
  const original = matrix.find((e) => e.fixture.state === state);
  const entry = { ...original, fixture: { ...original.fixture, ...overrides } };
  const page = {
    on: vi.fn(),
    setDefaultTimeout: vi.fn(),
    exposeFunction: vi.fn(),
    addInitScript: vi.fn(),
    goto: vi.fn(),
    waitForSelector: vi.fn(),
    getByTestId: () => ({ waitFor: vi.fn() }),
    ...controls,
  };
  const browser = { newContext: async () => ({ newPage: async () => page, close: vi.fn() }) };
  const { assertions } = await runScenario(browser, 'about:blank', entry, {
    screenshotsDir: os.tmpdir(),
  });
  expect(assertions.passed).toBe(false);
  expect(assertions.violations).toEqual([
    { category: 'runner-exception', selector: entry.fixture.id, message },
  ]);
}
test.each([
  'execution-tools',
  'execution-running',
  'lin-channel-picker',
  'arch-instance-picker',
  'help',
  'application-preview',
  'change-preview',
  'connection-preview',
  'large-project-preview',
])('G3-G5 %s fails if the real entry throws', async (state) => {
  const missing = () => {
    throw Error('missing entry');
  };
  await expectFailure(
    state,
    {
      locator: missing,
      getByRole: missing,
      getByTestId: (id) =>
        ['architecture-canvas', 'welcome-window'].includes(id) ? { waitFor: vi.fn() } : missing(),
    },
    'missing entry',
  );
});
test.each(['lin-channel-picker', 'arch-instance-picker'])(
  'G4/G5 %s fails if the click mounts no dialog',
  async (state) => {
    const click = vi.fn();
    await expectFailure(
      state,
      {
        locator: (selector) =>
          selector === '.workbench-dialog'
            ? {
                waitFor: () => {
                  throw Error('not mounted');
                },
              }
            : { click },
      },
      'not mounted',
    );
    expect(click).toHaveBeenCalledOnce();
  },
);
test('G3 rejects a missing field before measuring geometry', async () => {
  await expectFailure(
    'execution-running',
    {
      getByTestId: (id) => ({
        click: vi.fn(),
        waitFor: () => {
          if (id === 'tb-status-session') throw Error('missing field');
        },
        scrollIntoViewIfNeeded: vi.fn(),
        evaluate: () => null,
      }),
    },
    'missing field',
  );
});

test.each(['execution-tools', 'execution-running'])(
  'G3 %s requires all six doctor results',
  (state) => {
    const config = session(state);
    config.toolchainDoctor.tools.pop();
    expect(() => requireTools(config)).toThrow(/toolchainDoctor.tools.ninja/);
    delete config.toolchainDoctor;
    expect(() => requireTools(config)).toThrow(/toolchainDoctor.tools/);
  },
);

test('G3 rejects a no-op recheck even if the UI reports ready', async () => {
  const config = session('execution-tools');
  const dispatch = createMockIpcDispatcher(config);
  expect((await dispatch('run_toolchain_doctor')).durationMs).toBe(220);
  // Even a stale UI that falsely displays the new result cannot fake an IPC call.
  const duration = {
    waitFor: vi.fn(),
    scrollIntoViewIfNeeded: vi.fn(),
    evaluate: () => null,
    filter: () => duration,
  };
  await expect(
    checkRecheck({ locator: () => duration, getByTestId: () => ({ click: vi.fn() }) }, config),
  ).rejects.toThrow(/Expected one doctor recheck/);
  expect((await dispatch('run_toolchain_doctor')).durationMs).toBe(437);
});

test.each([
  ['wrong-field', '8', '24', 'Unexpected signal field'],
  ['f-sig-overlap-pos', '9', '24', 'Stale original signal value'],
  ['f-sig-overlap-pos', '8', '16', 'Unexpected submitted signal value'],
])('G5 rejects %s %s -> %s', async (fieldId, original, next, message) => {
  const config = session('change-preview');
  const dispatch = createMockIpcDispatcher(config);
  const field = config.projection.fields.find((f) => f.fieldId === 'f-sig-overlap-pos');
  const value = (lexeme) => ({ ...field.current, value: { ...field.current.value, lexeme } });
  const change = {
    op: 'set-value',
    changeId: fieldId,
    field: { kind: 'existing', fieldId },
    expected: value(original),
    value: value(next),
  };
  await expect(
    dispatch('prepare_configuration_change', { changeSet: { changes: [change] } }),
  ).rejects.toThrow(message);
});

test('G5 rejects a wrapped or overlapping gateway footer', () => {
  const boxes = [0, 120, 240, 360].map((x) => ({ x, y: 20, width: 110, height: 30 }));
  expect(() => assertGatewayRow(boxes)).not.toThrow();
  expect(() =>
    assertGatewayRow(boxes.map((box, i) => ({ ...box, y: [20, 19, 21, 20][i] }))),
  ).toThrow(/wrapped/);
  boxes[3].y += 32;
  expect(() => assertGatewayRow(boxes)).toThrow(/wrapped/);
  boxes[3] = { ...boxes[2] };
  expect(() => assertGatewayRow(boxes)).toThrow(/overlap/);
});

// Keep the real afterCapture hook and runner verdict. jsdom supplies actual
// activeElement transitions while the keyboard double injects one fault at a time.
test.each([
  ['swallowed', 'Tab did not reach control 1'],
  ['escape', 'Tab escaped dialog'],
  ['reverse escape', 'Shift+Tab escaped dialog'],
  ['lost', 'No focused page control'],
  ['wrong', 'Wrong dialog return target'],
  ['disabled', 'Returned control disabled'],
  ['dirty', expect.stringMatching(/^Escape changed the underlying workbench/)],
])('G5 afterCapture fails the scenario on %s', async (fault, message) => {
  document.body.innerHTML =
    '<main><button>Open</button><button class="toolbar-search">Search</button></main><section class="workbench-dialog"><button class="dialog-close-btn">Close</button><button>Cancel</button><button>Apply</button></section>';
  const shell = document.querySelector('main');
  const opener = shell.firstElementChild;
  const dialog = document.querySelector('.workbench-dialog');
  const controls = [...dialog.querySelectorAll('button')];
  for (const control of controls) control.getClientRects = () => [{}];
  const press = (key) => {
    const index = controls.indexOf(document.activeElement);
    if (key === 'Escape') {
      dialog.remove();
      if (fault !== 'lost') opener.focus();
      if (fault === 'disabled') opener.setAttribute('aria-disabled', 'true');
      if (fault === 'dirty') opener.dataset.testid = 'toolbar-save-dirty-dot';
    } else if (
      fault === 'escape' ||
      (fault === 'reverse escape' && key === 'Shift+Tab' && index === 0)
    ) {
      opener.focus();
    } else if (fault !== 'swallowed') {
      controls[(index + (key === 'Tab' ? 1 : 2)) % 3].focus();
    }
  };
  const page = {
    mouse: { move: vi.fn() },
    screenshot: vi.fn(),
    evaluate: () => ({ violations: [], hoverTargetCount: 0 }),
    keyboard: { press },
    locator: (selector) => ({
      evaluate: (fn) => fn(selector === '.toolbar-search' ? shell.querySelector(selector) : dialog),
      locator: (selector) => dialog.querySelector(selector),
      waitFor: () => {
        if (dialog.isConnected) throw Error('Still mounted');
      },
    }),
    getByTestId: () => ({
      evaluate: (fn) => fn(shell),
      locator: (selector) => ({
        waitFor: () => {
          if (!shell.querySelector(selector)) throw Error('No focused page control');
        },
        isEnabled: () => shell.querySelector(selector).getAttribute('aria-disabled') !== 'true',
        click: vi.fn(),
      }),
    }),
  };
  await expectFailure(fault === 'wrong' ? 'help' : 'settings-appearance', page, message, {
    navigate: vi.fn(),
  });
  expect(page.screenshot).toHaveBeenCalledOnce();
  document.body.replaceChildren();
});

test('G5 project creation preview returns a separate 6,513-line ARXML file', async () => {
  const dispatch = createMockIpcDispatcher(session('large-project-preview'));
  const { value } = await dispatch('preview_project_creation', {
    templateId: 'standard-ecu',
    name: 'Body',
    directory: '/workspace/Body',
  });
  expect(value.files[0].path).toBe('ecuc.arxml');
  const lines = value.files[0].contents.split('\n');
  expect(lines).toHaveLength(6513);
  expect(lines.at(-1)).toBe('</AUTOSAR>');
});
