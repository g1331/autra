import { expect, test, vi } from 'vitest';
import { expandFixtureMatrix } from './fixtures/ui-states/registry.mjs';
import { requireChannels, requireTools } from './fixtures/ui-states/review-gates.mjs';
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
  'create-gateway-pdur',
  'create-gateway-com',
  'external-file-conflict',
  'large-delivery',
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
async function expectFailure(state, controls, message) {
  const entry = matrix.find((e) => e.fixture.state === state);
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
])('G3-G5 %s fails if the real entry throws', async (state) => {
  const missing = () => {
    throw Error('missing entry');
  };
  await expectFailure(
    state,
    {
      locator: missing,
      getByRole: missing,
      getByTestId: (id) => (id === 'architecture-canvas' ? { waitFor: vi.fn() } : missing()),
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
