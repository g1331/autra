// @vitest-environment jsdom
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, test } from 'vitest';
import { expandFixtureMatrix } from './fixtures/ui-states/registry.mjs';
import {
  buildChangedCollagePng,
  classifyDiffPercent,
  compareScreenshots,
  writePngSync,
} from './ui-review/diff-and-collage.mjs';
import { generateReportHtml } from './ui-review/report-html.mjs';
import { auditDomHardAssertions } from './ui-review/assertions.mjs';
import { resolveReviewAsset, validateReviewDirectories } from './ui-review/runner.mjs';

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

describe('Hard DOM assertion negative counterexamples (#1128)', () => {
  function setupSyntheticDom({ vw = 1080, vh = 720, html = '' } = {}) {
    document.body.innerHTML = html;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: vw });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: vh });
  }

  function mockRect(el, { left, top, right, bottom }) {
    el.getBoundingClientRect = () => ({
      left,
      top,
      right,
      bottom,
      width: Math.max(0, right - left),
      height: Math.max(0, bottom - top),
      x: left,
      y: top,
      toJSON: () => ({}),
    });
  }

  afterEach(() => {
    document.body.innerHTML = '';
  });

  test('rejects vertical bottom clipping and horizontal clipping on visible primary buttons', () => {
    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <main>
          <button type="button" class="primary-button" data-testid="clipped-bottom-btn">Apply</button>
          <button type="button" class="primary-button" data-testid="clipped-right-btn">Next</button>
          <button type="button" class="primary-button" data-testid="healthy-btn">OK</button>
        </main>
      `,
    });
    mockRect(document.querySelector('[data-testid="clipped-bottom-btn"]'), {
      left: 40,
      top: 702,
      right: 160,
      bottom: 734,
    });
    mockRect(document.querySelector('[data-testid="clipped-right-btn"]'), {
      left: 1020,
      top: 120,
      right: 1110,
      bottom: 152,
    });
    mockRect(document.querySelector('[data-testid="healthy-btn"]'), {
      left: 40,
      top: 120,
      right: 140,
      bottom: 152,
    });

    const audit = auditDomHardAssertions({ doc: document, win: window });
    const clipping = audit.violations.filter((v) => v.category === 'viewport-clipping');
    expect(clipping.map((v) => v.selector)).toEqual([
      'button[data-testid="clipped-bottom-btn"]',
      'button[data-testid="clipped-right-btn"]',
    ]);
  });

  test('rejects bare data-state and empty aria-describedby on disabled buttons while accepting genuine explanations', () => {
    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <div>
          <button type="button" disabled data-state="closed" data-testid="bare-state-btn">Run</button>
          <span data-state="closed">
            <button type="button" disabled data-testid="bare-parent-state-btn">Stop</button>
          </span>
          <span id="empty-desc">   </span>
          <button type="button" disabled aria-describedby="empty-desc" data-testid="empty-desc-btn">Export</button>
          <span id="real-desc">Start virtual ECU first</span>
          <button type="button" disabled aria-describedby="real-desc" data-testid="good-desc-btn">Send</button>
          <button type="button" disabled title="Missing key hex" data-testid="good-title-btn">Key</button>
          <span class="disabled-tooltip-wrap" data-disabled-reason="Read only">
            <button type="button" disabled data-testid="good-wrap-btn">Edit</button>
          </span>
          <button type="button" disabled data-tooltip-label="Collapse all" data-testid="good-tooltip-btn">Collapse</button>
        </div>
      `,
    });

    let y = 40;
    for (const btn of document.querySelectorAll('button')) {
      mockRect(btn, { left: 40, top: y, right: 160, bottom: y + 28 });
      y += 36;
    }

    const audit = auditDomHardAssertions({ doc: document, win: window });
    const disabledViolations = audit.violations.filter(
      (v) => v.category === 'undocumented-disabled-button',
    );
    expect(disabledViolations.map((v) => v.selector)).toEqual([
      'button[data-testid="bare-state-btn"]',
      'button[data-testid="bare-parent-state-btn"]',
      'button[data-testid="empty-desc-btn"]',
    ]);
  });

  test('rejects multi-line, ellipsized, clipped, micro-font standing copy and unclassified slots (#1171)', () => {
    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <main>
          <p data-copy-role="standing" data-copy-key="good.line" data-testid="good-standing" style="font-size: 12px;">Single crisp line</p>
          <p data-copy-role="standing" data-copy-key="bad.multiline" data-testid="bad-multiline" style="font-size: 12px;">Wrapped onto two visual lines</p>
          <p data-copy-role="standing" data-copy-key="bad.ellipsis" data-testid="bad-ellipsis" style="font-size: 12px; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">Cheating with ellipsis</p>
          <p data-copy-role="standing" data-copy-key="bad.clipped" data-testid="bad-clipped" style="font-size: 12px;">Clipped horizontally</p>
          <p data-copy-role="standing" data-copy-key="bad.micro" data-testid="bad-micro" style="font-size: 9px;">Too tiny font cheat</p>
          <p class="stage-subtitle" data-testid="unclassified-subtitle">Forgotten standing subtitle</p>
        </main>
      `,
    });

    const goodEl = document.querySelector('[data-testid="good-standing"]');
    const multiEl = document.querySelector('[data-testid="bad-multiline"]');
    const ellipsisEl = document.querySelector('[data-testid="bad-ellipsis"]');
    const clippedEl = document.querySelector('[data-testid="bad-clipped"]');
    const microEl = document.querySelector('[data-testid="bad-micro"]');
    const unclassifiedEl = document.querySelector('[data-testid="unclassified-subtitle"]');

    let y = 20;
    for (const el of [goodEl, multiEl, ellipsisEl, clippedEl, microEl, unclassifiedEl]) {
      mockRect(el, { left: 20, top: y, right: 300, bottom: y + 18 });
      y += 26;
    }

    Object.defineProperty(clippedEl, 'clientWidth', { configurable: true, value: 180 });
    Object.defineProperty(clippedEl, 'scrollWidth', { configurable: true, value: 260 });

    const origCreateRange = document.createRange.bind(document);
    const createRangeSpy = () => {
      const range = origCreateRange();
      let selectedEl = null;
      const origSelect = range.selectNodeContents.bind(range);
      range.selectNodeContents = (node) => {
        selectedEl = node;
        return origSelect(node);
      };
      range.getClientRects = () => {
        if (selectedEl === multiEl) {
          return [
            { left: 20, top: 46, right: 260, bottom: 64, width: 240, height: 18 },
            { left: 20, top: 66, right: 180, bottom: 84, width: 160, height: 18 },
          ];
        }
        return [{ left: 20, top: 20, right: 200, bottom: 38, width: 180, height: 18 }];
      };
      return range;
    };
    const prevCreateRange = document.createRange;
    document.createRange = createRangeSpy;
    try {
      const audit = auditDomHardAssertions({ doc: document, win: window });
      expect(
        audit.violations
          .filter((v) => v.category === 'standing-copy-multiline')
          .map((v) => v.selector),
      ).toEqual(['p[data-testid="bad-multiline"]']);

      expect(
        audit.violations
          .filter((v) => v.category === 'standing-copy-clipped')
          .map((v) => v.selector),
      ).toEqual([
        'p[data-testid="bad-ellipsis"]',
        'p[data-testid="bad-clipped"]',
        'p[data-testid="bad-micro"]',
      ]);

      expect(
        audit.violations
          .filter((v) => v.category === 'unclassified-copy-slot')
          .map((v) => v.selector),
      ).toEqual(['p[data-testid="unclassified-subtitle"]']);
    } finally {
      document.createRange = prevCreateRange;
    }
  });
});

describe('Review runner directory safety validation (#1128)', () => {
  test('rejects --out inside repo, outside os.tmpdir(), or equal/nested with --base before mkdir', () => {
    const fakeTmpRoot = makeTempDir();
    const fakeRepoRoot = makeTempDir();

    const insideRepoOut = path.join(fakeRepoRoot, 'ui', 'forbidden-review-out');
    expect(() =>
      validateReviewDirectories({
        outDir: insideRepoOut,
        repoRoot: fakeRepoRoot,
        tmpRoot: fakeTmpRoot,
      }),
    ).toThrow(/git working tree/i);
    expect(fs.existsSync(insideRepoOut)).toBe(false);

    const outsideTmpOut = path.resolve(fakeTmpRoot, '..', 'autra-outside-tmp-forbidden');
    expect(() =>
      validateReviewDirectories({
        outDir: outsideTmpOut,
        repoRoot: fakeRepoRoot,
        tmpRoot: fakeTmpRoot,
      }),
    ).toThrow(/outside OS temp dir/i);
    expect(fs.existsSync(outsideTmpOut)).toBe(false);

    expect(() =>
      validateReviewDirectories({
        outDir: fakeTmpRoot,
        repoRoot: fakeRepoRoot,
        tmpRoot: fakeTmpRoot,
      }),
    ).toThrow(/outside OS temp dir/i);

    const baseDir = path.join(fakeTmpRoot, 'baseline-run');
    fs.mkdirSync(baseDir, { recursive: true });
    expect(() =>
      validateReviewDirectories({
        outDir: path.join(baseDir, 'sub', '..'),
        baseDir,
        repoRoot: fakeRepoRoot,
        tmpRoot: fakeTmpRoot,
      }),
    ).toThrow(/clobber baseline/i);

    const nestedOut = path.join(baseDir, 'child-out');
    expect(() =>
      validateReviewDirectories({
        outDir: nestedOut,
        baseDir,
        repoRoot: fakeRepoRoot,
        tmpRoot: fakeTmpRoot,
      }),
    ).toThrow(/clobber baseline/i);
    expect(fs.existsSync(nestedOut)).toBe(false);

    const parentOut = path.join(fakeTmpRoot, 'parent-out');
    const nestedBase = path.join(parentOut, 'inner-base');
    expect(() =>
      validateReviewDirectories({
        outDir: parentOut,
        baseDir: nestedBase,
        repoRoot: fakeRepoRoot,
        tmpRoot: fakeTmpRoot,
      }),
    ).toThrow(/clobber baseline/i);
    expect(fs.existsSync(parentOut)).toBe(false);

    const siblingOut = path.join(fakeTmpRoot, 'current-run');
    const validated = validateReviewDirectories({
      outDir: siblingOut,
      baseDir,
      repoRoot: fakeRepoRoot,
      tmpRoot: fakeTmpRoot,
    });
    expect(validated.outDir).toBe(path.join(fs.realpathSync(fakeTmpRoot), 'current-run'));
    expect(validated.baseDir).toBe(fs.realpathSync(baseDir));
  });
});

test('review assets cannot resolve into a sibling sharing the build prefix', () => {
  const root = makeTempDir();
  const build = path.join(root, 'dir');
  fs.mkdirSync(build);
  fs.mkdirSync(path.join(root, 'dir-other'));
  fs.writeFileSync(path.join(root, 'dir-other', 'asset.js'), 'sibling');
  fs.writeFileSync(path.join(build, 'asset.js'), 'local');
  expect(resolveReviewAsset(build, '/asset.js?v=1')).toBe(path.join(build, 'asset.js'));
  expect(resolveReviewAsset(build, '/../dir-other/asset.js')).toBe(path.join(build, 'index.html'));
});

test('double-dot prefixes are ordinary child names in review directories', () => {
  const tmpRoot = makeTempDir();
  const repoRoot = path.join(tmpRoot, 'repo');
  const outDir = path.join(tmpRoot, '..autra-review');
  expect(validateReviewDirectories({ tmpRoot, repoRoot, outDir }).outDir).toBe(outDir);
  expect(() =>
    validateReviewDirectories({ tmpRoot, repoRoot, outDir: path.join(repoRoot, '..evil') }),
  ).toThrow(/git working tree/i);
});
