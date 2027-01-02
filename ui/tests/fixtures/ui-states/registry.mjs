/**
 * Central Registry for Autra's Lightweight UI State Fixture Gallery (#1128).
 *
 * - Combines view fixtures (`buildBasicViewFixtures`) and advanced/modal fixtures
 *   (`buildAdvancedViewAndModalFixtures`) into `UI_STATE_FIXTURES`.
 * - Orthogonal Sampling (expanded dynamically by `expandFixtureMatrix`):
 *     1. `dark-zh-1080`  (1080×720, Dark, zh-CN) — all fixtures
 *     2. `light-en-1440` (1440×900, Light, en)   — all fixtures
 *     3. `dark-zh-1440`  (1440×900, Dark, zh-CN) — fixtures marked `flagship: true`
 *     4. `light-en-1080` (1080×720, Light, en)   — fixtures marked `en1080: true`
 *   fullMatrix fixtures instead cover both languages and themes at both sizes.
 */
import { buildReviewGates } from './review-gates.mjs';
import { buildBasicViewFixtures } from './views-basic.mjs';
import { buildAdvancedViewAndModalFixtures } from './views-advanced.mjs';
import { buildToastReviewFixtures } from './toast-review.mjs';
import { buildConfigurationReviewFixtures } from './configuration-review.mjs';

export const ORTHOGONAL_BASELINES = [
  {
    id: 'dark-zh-1080',
    label: '1080×720 · Dark · zh-CN',
    viewport: { width: 1080, height: 720 },
    theme: 'dark',
    language: 'zh-CN',
  },
  {
    id: 'light-en-1440',
    label: '1440×900 · Light · en',
    viewport: { width: 1440, height: 900 },
    theme: 'light',
    language: 'en',
  },
];

export const FLAGSHIP_EXTRA_BASELINE = {
  id: 'dark-zh-1440',
  label: '1440×900 · Dark · zh-CN (Flagship)',
  viewport: { width: 1440, height: 900 },
  theme: 'dark',
  language: 'zh-CN',
};

export const EN_1080_EXTRA_BASELINE = {
  id: 'light-en-1080',
  label: '1080×720 · Light · en',
  viewport: { width: 1080, height: 720 },
  theme: 'light',
  language: 'en',
};

const baseFixtures = [...buildBasicViewFixtures(), ...buildAdvancedViewAndModalFixtures()];

export const UI_STATE_FIXTURES = [
  ...baseFixtures,
  ...buildReviewGates(baseFixtures),
  ...buildToastReviewFixtures(),
  ...buildConfigurationReviewFixtures(),
];
const fullMatrix = ['dark', 'light'].flatMap((theme) =>
  ['zh-CN', 'en'].flatMap((language) =>
    ORTHOGONAL_BASELINES.map(({ viewport }) => ({
      id: [theme, language.split('-')[0], viewport.width].join('-'),
      label: viewport.width + '×' + viewport.height + ' · ' + theme + ' · ' + language,
      theme,
      language,
      viewport,
    })),
  ),
);
export function sanitizeScenarioSlug(fixtureId, baselineId) {
  return `${fixtureId}__${baselineId}`.replace(/[^a-zA-Z0-9_-]+/g, '_');
}

/**
 * Expands the fixture catalog into the orthogonal capture matrix.
 * Supports `--filter <expr>` matching view name, state id, or comma-separated tokens.
 */
export function expandFixtureMatrix({ filter = '' } = {}) {
  const tokens = String(filter || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  const selectedFixtures =
    tokens.length === 0
      ? UI_STATE_FIXTURES
      : UI_STATE_FIXTURES.filter((fixture) =>
          tokens.some(
            (token) =>
              fixture.view.toLowerCase() === token ||
              fixture.id.toLowerCase().includes(token) ||
              fixture.state.toLowerCase() === token,
          ),
        );

  const scenarios = [];
  for (const fixture of selectedFixtures) {
    const baselines = fixture.fullMatrix ? [...fullMatrix] : [...ORTHOGONAL_BASELINES];
    if (!fixture.fullMatrix && fixture.flagship) baselines.push(FLAGSHIP_EXTRA_BASELINE);
    if (!fixture.fullMatrix && fixture.en1080) baselines.push(EN_1080_EXTRA_BASELINE);

    for (const baseline of baselines) {
      scenarios.push({
        scenarioId: sanitizeScenarioSlug(fixture.id, baseline.id),
        fixture,
        baseline,
      });
    }
  }
  return scenarios;
}
