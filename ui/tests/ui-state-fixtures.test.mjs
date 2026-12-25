import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, test } from 'vitest';
import {
  CORE_VIEWS,
  ORTHOGONAL_BASELINES,
  UI_STATE_FIXTURES,
  expandFixtureMatrix,
} from './fixtures/ui-states/registry.mjs';
import {
  buildChangedCollagePng,
  classifyDiffPercent,
  compareScreenshots,
  writePngSync,
} from './ui-review/diff-and-collage.mjs';
import { generateReportHtml } from './ui-review/report-html.mjs';

const tempDirs = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autra-ui-review-unit-'));
  tempDirs.push(dir);
  return dir;
}

function makeSolidPng(width, height, rgba) {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = rgba[0];
    png.data[i + 1] = rgba[1];
    png.data[i + 2] = rgba[2];
    png.data[i + 3] = rgba[3];
  }
  return png;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('UI state fixture gallery registry (#1128)', () => {
  test('registers all 8 core views with 24 view states + 3 heavy modal sub-states and orthogonal sampling', () => {
    const viewFixtures = UI_STATE_FIXTURES.filter((f) => f.kind === 'view');
    const modalFixtures = UI_STATE_FIXTURES.filter((f) => f.kind === 'modal');

    expect(CORE_VIEWS).toHaveLength(8);
    expect(new Set(viewFixtures.map((f) => f.view))).toEqual(new Set(CORE_VIEWS));
    expect(viewFixtures).toHaveLength(24);
    expect(modalFixtures.map((f) => f.state)).toEqual([
      'dbc-delta',
      'export-handoff',
      'event-binding',
    ]);

    const flagships = UI_STATE_FIXTURES.filter((f) => f.flagship);
    expect(flagships).toHaveLength(5);

    expect(ORTHOGONAL_BASELINES.map((b) => b.id)).toEqual(['dark-zh-1080', 'light-en-1440']);
    const fullMatrix = expandFixtureMatrix();
    expect(fullMatrix).toHaveLength(27 * 2 + 5);
  });

  test('supports --filter by view name, state id, and comma-separated selectors', () => {
    const commOnly = expandFixtureMatrix({ filter: 'communication' });
    expect(commOnly.length).toBeGreaterThan(0);
    expect(commOnly.every((s) => s.fixture.view === 'communication')).toBe(true);

    const multi = expandFixtureMatrix({ filter: 'modal/event-binding,testbench/blocked' });
    expect(multi.map((s) => s.fixture.id)).toEqual([
      'testbench/blocked',
      'testbench/blocked',
      'modal/event-binding',
      'modal/event-binding',
    ]);
  });
});

describe('Visual diff soft thresholds, collage, and self-contained report (#1128)', () => {
  test('classifies soft pixelmatch diff thresholds accurately', () => {
    expect(classifyDiffPercent(null)).toBe('no-base');
    expect(classifyDiffPercent(0)).toBe('unchanged');
    expect(classifyDiffPercent(0.14)).toBe('unchanged');
    expect(classifyDiffPercent(0.15)).toBe('minor');
    expect(classifyDiffPercent(1.99)).toBe('minor');
    expect(classifyDiffPercent(2.0)).toBe('minor');
    expect(classifyDiffPercent(2.01)).toBe('major');
  });

  test('computes 0% diff on identical screenshots and generates red-green diff + changed-only collage + report.html', () => {
    const dir = makeTempDir();
    const baseA = path.join(dir, 'base-a.png');
    const curA = path.join(dir, 'cur-a.png');
    const diffA = path.join(dir, 'diff-a.png');
    const baseB = path.join(dir, 'base-b.png');
    const curB = path.join(dir, 'cur-b.png');
    const diffB = path.join(dir, 'diff-b.png');

    writePngSync(baseA, makeSolidPng(40, 24, [24, 26, 32, 255]));
    writePngSync(curA, makeSolidPng(40, 24, [24, 26, 32, 255]));

    writePngSync(baseB, makeSolidPng(40, 24, [24, 26, 32, 255]));
    writePngSync(curB, makeSolidPng(40, 24, [220, 60, 60, 255]));

    const same = compareScreenshots({ beforePath: baseA, afterPath: curA, diffOutPath: diffA });
    expect(same.status).toBe('unchanged');
    expect(same.diffPercent).toBe(0);

    const changed = compareScreenshots({ beforePath: baseB, afterPath: curB, diffOutPath: diffB });
    expect(changed.status).toBe('major');
    expect(changed.diffPercent).toBe(100);
    expect(fs.existsSync(diffB)).toBe(true);

    const scenarios = [
      {
        scenarioId: 'a',
        fixtureId: 'source-entry/empty',
        view: 'source-entry',
        state: 'empty',
        kind: 'view',
        title: 'Unchanged Scenario',
        flagship: false,
        baselineId: 'dark-zh-1080',
        baselineLabel: '1080x720 Dark zh-CN',
        viewport: { width: 1080, height: 720 },
        durationMs: 120,
        screenshotPath: curA,
        assertions: { passed: true, violationCount: 0, testbenchMonitorTop: null, violations: [] },
        diff: same,
      },
      {
        scenarioId: 'b',
        fixtureId: 'testbench/running-stress',
        view: 'testbench',
        state: 'running-stress',
        kind: 'view',
        title: 'Changed Scenario',
        flagship: true,
        baselineId: 'dark-zh-1440',
        baselineLabel: '1440x900 Dark zh-CN',
        viewport: { width: 1440, height: 900 },
        durationMs: 180,
        screenshotPath: curB,
        assertions: { passed: true, violationCount: 0, testbenchMonitorTop: 420, violations: [] },
        diff: changed,
      },
    ];

    const collageOut = path.join(dir, 'collage-changed.png');
    const collage = buildChangedCollagePng(scenarios, collageOut);
    expect(collage).toMatchObject({ path: collageOut, count: 1, mode: 'changed-diff' });
    expect(fs.existsSync(collageOut)).toBe(true);

    const html = generateReportHtml({
      timestamp: '2026-12-25T08:00:00.000Z',
      baseDir: dir,
      durationMs: 500,
      totals: {
        scenarios: 2,
        hardPassed: 2,
        hardFailed: 0,
        diffMajor: 1,
        diffMinor: 0,
        diffUnchanged: 1,
      },
      e2e: {
        passed: true,
        passedCount: 3,
        total: 3,
        durationMs: 8500,
        scripts: [
          { id: 'script-a', title: 'Script A', passed: true, durationMs: 2500, summary: 'OK' },
        ],
      },
      scenarios,
    });
    expect(html).toContain('Autra UI State Fixture Gallery');
    expect(html).toContain('Interactive Slider');
    expect(html).toContain('data:image/png;base64,');
    expect(html).toContain('testbench/running-stress');
  });
});
