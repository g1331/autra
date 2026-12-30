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
import {
  LEFT_ACCENT_AUDIT_SELECTORS,
  auditDomHardAssertions,
  runDomHardAssertions,
} from './ui-review/assertions.mjs';
import {
  buildReviewAssetIndex,
  resolveReviewAsset,
  validateReviewDirectories,
} from './ui-review/runner.mjs';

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

  test('rejects a stacked, duplicated or incorrectly sized bottom bar at narrow width', () => {
    setupSyntheticDom({
      vw: 860,
      html: `<section class="bottom-tools"></section>
        <footer class="statusbar"><nav class="tool-tabs"><div class="tool-tabs-list">
          ${'<button>Tool</button>'.repeat(5)}
        </div></nav></footer>`,
    });
    const footer = document.querySelector('.statusbar');
    const drawer = document.querySelector('.bottom-tools');
    const hasViolation = () =>
      auditDomHardAssertions({ doc: document, win: window }).violations.some(
        (v) => v.category === 'bottom-bar-layout',
      );
    Object.defineProperty(footer, 'offsetHeight', { configurable: true, value: 30 });
    expect(hasViolation()).toBe(false);
    Object.defineProperty(drawer, 'offsetHeight', { configurable: true, value: 31 });
    expect(hasViolation()).toBe(true);
    drawer.classList.add('is-open');
    drawer.append(footer.firstElementChild.cloneNode(true));
    expect(hasViolation()).toBe(true);
    footer.replaceChildren();
    expect(hasViolation()).toBe(false);
    drawer.classList.remove('is-open');
    footer.append(drawer.firstElementChild);
    Object.defineProperty(drawer, 'offsetHeight', { value: 0 });
    Object.defineProperty(footer, 'offsetHeight', { value: 24 });
    expect(hasViolation()).toBe(true);
  });

  test('checks overlap against the painted part of a scrolled primary action', () => {
    setupSyntheticDom({
      html: `<main style="overflow-y: auto"><button class="primary-button">Verify</button></main>
        <footer class="statusbar"><button>Build</button></footer>`,
    });
    const main = document.querySelector('main');
    Object.defineProperties(main, { scrollHeight: { value: 800 }, clientHeight: { value: 680 } });
    mockRect(main, { left: 0, right: 1080, top: 0, bottom: 680 });
    mockRect(main.querySelector('button'), { left: 20, right: 120, top: 670, bottom: 700 });
    const tab = document.querySelector('footer button');
    const overlaps = () =>
      auditDomHardAssertions({ doc: document, win: window }).violations.filter(
        (v) => v.category === 'button-overlap',
      );
    mockRect(tab, { left: 20, right: 120, top: 690, bottom: 714 });
    expect(overlaps()).toHaveLength(0);
    mockRect(tab, { left: 20, right: 120, top: 675, bottom: 699 });
    expect(overlaps()).toHaveLength(1);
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

  test('rejects multi-line, ellipsized, clipped, micro-font, parent-clipped, missing/unknown-key standing copy, unclassified slots, and clipped DID locate buttons (#1171)', () => {
    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <main>
          <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="good-standing" style="font-size: 12px;">Single crisp line</p>
          <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="bad-multiline" style="font-size: 12px;">Wrapped onto two visual lines</p>
          <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="bad-ellipsis" style="font-size: 12px; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">Cheating with ellipsis</p>
          <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="bad-clipped" style="font-size: 12px;">Clipped horizontally</p>
          <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="bad-micro" style="font-size: 9px;">Too tiny font cheat</p>
          <div data-testid="clip-parent" style="overflow: hidden;">
            <span data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="bad-parent-clipped" style="font-size: 12px;">Clipped by parent overflow hidden</span>
          </div>
          <p data-copy-role="standing" data-testid="bad-missing-key" style="font-size: 12px;">Missing standing key</p>
          <p data-copy-role="standing" data-copy-key="editor.unknown.unregisteredKey" data-testid="bad-unknown-key" style="font-size: 12px;">Unknown standing key</p>
          <p class="stage-subtitle" data-testid="unclassified-subtitle">Forgotten standing subtitle</p>
          <p class="field-help" data-testid="unclassified-field-help">Forgotten field help</p>
          <p class="dbc-mode-hint" data-testid="unclassified-dbc-hint">Forgotten dbc hint</p>
          <div class="eng-table-wrap" data-allow-hscroll="true" data-testid="did-table-wrap">
            <table class="eng-table diag-did-table">
              <tbody>
                <tr>
                  <td>0xF190</td>
                  <td><button type="button" data-testid="did-locate-clipped">定位</button></td>
                </tr>
                <tr>
                  <td>0x2201</td>
                  <td><button type="button" data-testid="did-locate-ok">定位</button></td>
                </tr>
              </tbody>
            </table>
          </div>
        </main>
      `,
    });

    const goodEl = document.querySelector('[data-testid="good-standing"]');
    const multiEl = document.querySelector('[data-testid="bad-multiline"]');
    const ellipsisEl = document.querySelector('[data-testid="bad-ellipsis"]');
    const clippedEl = document.querySelector('[data-testid="bad-clipped"]');
    const microEl = document.querySelector('[data-testid="bad-micro"]');
    const clipParent = document.querySelector('[data-testid="clip-parent"]');
    const parentClippedEl = document.querySelector('[data-testid="bad-parent-clipped"]');
    const missingKeyEl = document.querySelector('[data-testid="bad-missing-key"]');
    const unknownKeyEl = document.querySelector('[data-testid="bad-unknown-key"]');
    const unclassifiedEl = document.querySelector('[data-testid="unclassified-subtitle"]');
    const unclassifiedFieldHelp = document.querySelector('[data-testid="unclassified-field-help"]');
    const unclassifiedDbcHint = document.querySelector('[data-testid="unclassified-dbc-hint"]');
    const didWrap = document.querySelector('[data-testid="did-table-wrap"]');
    const didTable = document.querySelector('.diag-did-table');
    const didClippedBtn = document.querySelector('[data-testid="did-locate-clipped"]');
    const didOkBtn = document.querySelector('[data-testid="did-locate-ok"]');

    let y = 20;
    for (const el of [
      goodEl,
      multiEl,
      ellipsisEl,
      clippedEl,
      microEl,
      missingKeyEl,
      unknownKeyEl,
      unclassifiedEl,
      unclassifiedFieldHelp,
      unclassifiedDbcHint,
    ]) {
      mockRect(el, { left: 20, top: y, right: 300, bottom: y + 18 });
      y += 24;
    }
    mockRect(clipParent, { left: 20, top: 300, right: 160, bottom: 324 });
    mockRect(parentClippedEl, { left: 20, top: 302, right: 240, bottom: 320 });
    mockRect(didWrap, { left: 20, top: 360, right: 760, bottom: 480 });
    mockRect(didTable, { left: 20, top: 360, right: 800, bottom: 480 });
    mockRect(didClippedBtn, { left: 730, top: 380, right: 790, bottom: 404 });
    mockRect(didOkBtn, { left: 680, top: 410, right: 750, bottom: 434 });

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
      const audit = auditDomHardAssertions({
        doc: document,
        win: window,
        standingKeys: ['editor.source.subtitle'],
      });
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
        'span[data-testid="bad-parent-clipped"]',
      ]);

      expect(
        audit.violations
          .filter((v) => v.category === 'standing-copy-unregistered-key')
          .map((v) => v.selector),
      ).toEqual(['p[data-testid="bad-missing-key"]', 'p[data-testid="bad-unknown-key"]']);

      expect(
        audit.violations
          .filter((v) => v.category === 'unclassified-copy-slot')
          .map((v) => v.selector),
      ).toEqual([
        'p[data-testid="unclassified-subtitle"]',
        'p[data-testid="unclassified-field-help"]',
        'p[data-testid="unclassified-dbc-hint"]',
      ]);

      expect(
        audit.violations.filter((v) => v.category === 'did-action-clipped').map((v) => v.selector),
      ).toEqual(['button[data-testid="did-locate-clipped"]']);
    } finally {
      document.createRange = prevCreateRange;
    }
  });

  test('catches outer overflow:hidden clipping through inner overflow:auto, enforces 1px line-top & 0px self-overflow tolerances, and rejects invalid/mismatched data-copy-role (#1171 P2-2/P2-3)', () => {
    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <main>
          <!-- Counterexample: 80px outer overflow:hidden wrapping 200px inner overflow:auto wrapping 150px single-line text -->
          <div data-testid="outer-hidden-80" style="overflow: hidden;">
            <div data-testid="inner-auto-200" style="overflow: auto;">
              <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="masked-outer-clip" style="font-size: 12px;">150px text clipped by 80px outer</p>
            </div>
          </div>

          <!-- Positive example: 400px outer overflow:hidden wrapping 400px inner overflow:auto with visible + scrolled-below text -->
          <div data-testid="outer-hidden-400" style="overflow: hidden;">
            <div data-testid="inner-auto-400" style="overflow: auto;">
              <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="scrollable-visible-ok" style="font-size: 12px;">Visible inside normal scroll box</p>
              <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="scrollable-below-fold-ok" style="font-size: 12px;">Scrolled below fold inside scroll box</p>
            </div>
          </div>

          <!-- Line-top tolerance boundaries: 1.0px merges (pass), 1.5px splits (fail) -->
          <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="line-top-1px-ok" style="font-size: 12px;">Inline badge 1px offset</p>
          <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="line-top-1.5px-fail" style="font-size: 12px;">Split line 1.5px offset</p>

          <!-- Self-overflow 0px tolerance boundary: scrollWidth = clientWidth + 1 must fail -->
          <p data-copy-role="standing" data-copy-key="editor.source.subtitle" data-testid="self-overflow-1px-fail" style="font-size: 12px;">One pixel self overflow</p>

          <!-- Role hygiene: typo role, whitespace-padded role bypass, standing key downgraded to diagnostic, non-standing key promoted to standing -->
          <p data-copy-role="standng" data-copy-key="editor.source.subtitle" data-testid="typo-role-fail" style="font-size: 12px;">Typo role</p>
          <p data-copy-role="standing " data-copy-key="editor.source.subtitle" data-testid="trailing-ws-role-fail" style="font-size: 12px;">Trailing space bypass attempt</p>
          <p data-copy-role=" standing" data-copy-key="editor.source.subtitle" data-testid="leading-ws-role-fail" style="font-size: 12px;">Leading space bypass attempt</p>
          <p data-copy-role="diagnostic" data-copy-key="editor.source.subtitle" data-testid="downgraded-standing-key-fail" style="font-size: 12px;">Standing key marked diagnostic</p>
          <p data-copy-role="standing" data-copy-key="editor.diag.subtitle" data-testid="promoted-nonstanding-key-fail" style="font-size: 12px;">Data key marked standing</p>
          <p data-copy-role="detail" data-copy-key="editor.arch.unconfiguredBannerLinError" data-testid="wrong-nonstanding-role-fail" style="font-size: 12px;">Diagnostic key marked detail</p>
          <p data-copy-role="diagnostic" data-copy-key="editor.source.subtitle " data-testid="diag-trailing-ws-key-fail" style="font-size: 12px;">Diagnostic with trailing-space standing key</p>
          <p data-copy-role="diagnostic" data-copy-key=" editor.source.subtitle" data-testid="diag-leading-ws-key-fail" style="font-size: 12px;">Diagnostic with leading-space standing key</p>
          <p data-copy-role="diagnostic" data-copy-key="editor.arch.unconfiguredBannerLinError" data-testid="valid-diagnostic-key-ok" style="font-size: 12px;">Diagnostic key marked diagnostic</p>
          <p data-copy-role="diagnostic" data-testid="valid-keyless-diagnostic-ok" style="font-size: 12px;">Valid keyless diagnostic message</p>
        </main>
      `,
    });

    const outer80 = document.querySelector('[data-testid="outer-hidden-80"]');
    const inner200 = document.querySelector('[data-testid="inner-auto-200"]');
    const maskedClip = document.querySelector('[data-testid="masked-outer-clip"]');
    const outer400 = document.querySelector('[data-testid="outer-hidden-400"]');
    const inner400 = document.querySelector('[data-testid="inner-auto-400"]');
    const scrollVisOk = document.querySelector('[data-testid="scrollable-visible-ok"]');
    const scrollBelowOk = document.querySelector('[data-testid="scrollable-below-fold-ok"]');
    const line1Ok = document.querySelector('[data-testid="line-top-1px-ok"]');
    const line15Fail = document.querySelector('[data-testid="line-top-1.5px-fail"]');
    const self1pxFail = document.querySelector('[data-testid="self-overflow-1px-fail"]');
    const typoFail = document.querySelector('[data-testid="typo-role-fail"]');
    const trailingWsRoleFail = document.querySelector('[data-testid="trailing-ws-role-fail"]');
    const leadingWsRoleFail = document.querySelector('[data-testid="leading-ws-role-fail"]');
    const downgradedFail = document.querySelector('[data-testid="downgraded-standing-key-fail"]');
    const promotedFail = document.querySelector('[data-testid="promoted-nonstanding-key-fail"]');
    const wrongNonStandingFail = document.querySelector(
      '[data-testid="wrong-nonstanding-role-fail"]',
    );
    const diagTrailingWsKeyFail = document.querySelector(
      '[data-testid="diag-trailing-ws-key-fail"]',
    );
    const diagLeadingWsKeyFail = document.querySelector('[data-testid="diag-leading-ws-key-fail"]');
    const validDiagOk = document.querySelector('[data-testid="valid-diagnostic-key-ok"]');
    const validKeylessDiagOk = document.querySelector(
      '[data-testid="valid-keyless-diagnostic-ok"]',
    );

    mockRect(outer80, { left: 20, top: 20, right: 100, bottom: 60 }); // 80px wide
    mockRect(inner200, { left: 20, top: 20, right: 220, bottom: 60 }); // 200px wide (oversized inside outer)
    mockRect(maskedClip, { left: 20, top: 24, right: 170, bottom: 42 }); // 150px wide (no scroll needed on inner, clipped by outer!)

    mockRect(outer400, { left: 20, top: 80, right: 420, bottom: 280 }); // 400x200
    mockRect(inner400, { left: 20, top: 80, right: 420, bottom: 280 }); // 400x200
    mockRect(scrollVisOk, { left: 28, top: 90, right: 178, bottom: 108 }); // visible 150px
    mockRect(scrollBelowOk, { left: 28, top: 340, right: 178, bottom: 358 }); // scrolled below inner 280px

    let y = 300;
    for (const el of [
      line1Ok,
      line15Fail,
      self1pxFail,
      typoFail,
      trailingWsRoleFail,
      leadingWsRoleFail,
      downgradedFail,
      promotedFail,
      wrongNonStandingFail,
      diagTrailingWsKeyFail,
      diagLeadingWsKeyFail,
      validDiagOk,
      validKeylessDiagOk,
    ]) {
      mockRect(el, { left: 20, top: y, right: 320, bottom: y + 18 });
      y += 24;
    }

    Object.defineProperty(self1pxFail, 'clientWidth', { configurable: true, value: 200 });
    Object.defineProperty(self1pxFail, 'scrollWidth', { configurable: true, value: 201 });

    const origCreateRange = document.createRange.bind(document);
    const prevCreateRange = document.createRange;
    document.createRange = () => {
      const range = origCreateRange();
      let selectedEl = null;
      const origSelect = range.selectNodeContents.bind(range);
      range.selectNodeContents = (node) => {
        selectedEl = node;
        return origSelect(node);
      };
      range.getClientRects = () => {
        if (selectedEl === line1Ok) {
          return [
            { left: 20, top: 300, right: 120, bottom: 318, width: 100, height: 18 },
            { left: 124, top: 301, right: 200, bottom: 319, width: 76, height: 18 },
          ];
        }
        if (selectedEl === line15Fail) {
          return [
            { left: 20, top: 324, right: 120, bottom: 342, width: 100, height: 18 },
            { left: 124, top: 325.5, right: 200, bottom: 343.5, width: 76, height: 18 },
          ];
        }
        return [{ left: 20, top: 20, right: 170, bottom: 38, width: 150, height: 18 }];
      };
      return range;
    };

    try {
      const audit = auditDomHardAssertions({
        doc: document,
        win: window,
        standingKeys: ['editor.source.subtitle'],
        nonStandingRoles: {
          'editor.diag.subtitle': 'data',
          'editor.arch.unconfiguredBannerLinError': 'diagnostic',
        },
      });

      expect(
        audit.violations
          .filter((v) => v.category === 'standing-copy-clipped')
          .map((v) => v.selector),
      ).toEqual(['p[data-testid="masked-outer-clip"]', 'p[data-testid="self-overflow-1px-fail"]']);

      expect(
        audit.violations
          .filter((v) => v.category === 'standing-copy-multiline')
          .map((v) => v.selector),
      ).toEqual(['p[data-testid="line-top-1.5px-fail"]']);

      expect(
        audit.violations.filter((v) => v.category === 'invalid-copy-role').map((v) => v.selector),
      ).toEqual([
        'p[data-testid="typo-role-fail"]',
        'p[data-testid="trailing-ws-role-fail"]',
        'p[data-testid="leading-ws-role-fail"]',
        'p[data-testid="downgraded-standing-key-fail"]',
        'p[data-testid="promoted-nonstanding-key-fail"]',
        'p[data-testid="wrong-nonstanding-role-fail"]',
        'p[data-testid="diag-trailing-ws-key-fail"]',
        'p[data-testid="diag-leading-ws-key-fail"]',
      ]);
    } finally {
      document.createRange = prevCreateRange;
    }
  });

  test('Category 8 (#1261): rejects oversized CAN ID inputs, crushed frame names, truncated Motorola triggers, redundant first-timeout tags, missing help button, and out-of-sync breadcrumbs', () => {
    setupSyntheticDom({
      vw: 1280,
      vh: 800,
      html: `
        <nav data-testid="breadcrumb-bar" class="breadcrumb-bar">
          <span class="crumb-active" data-testid="crumb-active">架构全景</span>
        </nav>
        <div class="document-tabs">
          <button role="tab" id="documents-tab-communication" aria-selected="true">通信与路由</button>
        </div>
        <table>
          <tbody>
            <tr class="comm-master-row" data-testid="bad-std-row">
              <td>
                <div class="comm-master-row-top">
                  <span class="cell-ellipsis" data-testid="crushed-name">BMS_2D5Pdu</span>
                  <div class="comm-master-row-right">
                    <input class="cell-input comm-master-id-input" data-testid="wide-std-id" value="0x2D5" />
                  </div>
                </div>
              </td>
            </tr>
            <tr class="comm-master-row" data-testid="bad-ext-row">
              <td>
                <div class="comm-master-row-top">
                  <span class="cell-ellipsis" data-testid="ok-ext-name">VCU_Ext_01</span>
                  <div class="comm-master-row-right">
                    <input class="cell-input comm-master-id-input is-ext" data-testid="wide-ext-id" value="0x18FF50E5" />
                  </div>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
        <table class="comm-signals-table has-first-timeout">
          <thead>
            <tr><th class="col-sig-first-timeout">首帧超时 (s)</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <button class="select-trigger comm-select-endian">
                  <span class="select-trigger-value" data-testid="clipped-motorola">Motorola (BE)</span>
                </button>
              </td>
              <td>
                <span class="comm-first-timeout-tag" data-testid="forbidden-fto-tag">0=等首帧</span>
              </td>
            </tr>
          </tbody>
        </table>
      `,
    });

    const mockBox = (selector, { w, h = 20, cw = w, sw = w }) => {
      const el = document.querySelector(selector);
      mockRect(el, { left: 10, top: 10, right: 10 + w, bottom: 10 + h });
      Object.defineProperty(el, 'clientWidth', { configurable: true, value: cw });
      Object.defineProperty(el, 'scrollWidth', { configurable: true, value: sw });
      return el;
    };

    mockBox('[data-testid="breadcrumb-bar"]', { w: 300, h: 28 });
    mockBox('[data-testid="crumb-active"]', { w: 80, h: 24 });
    mockBox('#documents-tab-communication', { w: 100, h: 28 });
    mockBox('[data-testid="bad-std-row"]', { w: 280, h: 36 });
    mockBox('[data-testid="crushed-name"]', { w: 45, cw: 45, sw: 72 });
    mockBox('[data-testid="wide-std-id"]', { w: 162 });
    mockBox('[data-testid="bad-ext-row"]', { w: 280, h: 36 });
    mockBox('[data-testid="ok-ext-name"]', { w: 130, cw: 130, sw: 72 });
    mockBox('[data-testid="wide-ext-id"]', { w: 120 });
    mockBox('.comm-signals-table.has-first-timeout', { w: 720, h: 100 });
    mockBox('[data-testid="clipped-motorola"]', { w: 50, cw: 50, sw: 75 });
    mockBox('[data-testid="forbidden-fto-tag"]', { w: 68, h: 18 });

    const badAudit = auditDomHardAssertions({ doc: document, win: window });
    const cats = badAudit.violations.map((v) => v.category);
    expect(cats).toContain('comm-frame-id-width');
    expect(badAudit.violations.filter((v) => v.category === 'comm-frame-id-width')).toHaveLength(2);
    expect(cats).toContain('comm-frame-name-crushed');
    expect(cats).toContain('comm-endian-truncated');
    expect(cats).toContain('comm-first-timeout-tag-forbidden');
    expect(cats).toContain('comm-first-timeout-help-missing');
    expect(cats).toContain('breadcrumb-tab-sync');

    // Now fix all 6 defects -> 0 Category 8 violations
    document.querySelector('[data-testid="crumb-active"]').textContent = '通信与路由';
    mockBox('[data-testid="crushed-name"]', { w: 199, cw: 199, sw: 72 });
    mockBox('[data-testid="wide-std-id"]', { w: 66 });
    mockBox('[data-testid="wide-ext-id"]', { w: 90 });
    mockBox('[data-testid="clipped-motorola"]', { w: 85, cw: 85, sw: 75 });
    document.querySelector('[data-testid="forbidden-fto-tag"]').remove();
    const helpBtn = document.createElement('button');
    helpBtn.type = 'button';
    helpBtn.setAttribute('data-testid', 'comm-first-timeout-help');
    helpBtn.textContent = '?';
    document.querySelector('.col-sig-first-timeout').appendChild(helpBtn);
    mockBox('[data-testid="comm-first-timeout-help"]', { w: 18, h: 18 });

    const cleanAudit = auditDomHardAssertions({ doc: document, win: window });
    const cat8Set = new Set([
      'comm-frame-id-width',
      'comm-frame-name-crushed',
      'comm-endian-truncated',
      'comm-first-timeout-tag-forbidden',
      'comm-first-timeout-help-missing',
      'comm-table-hscroll',
      'comm-pos-cell-clipped',
      'comm-matrix-selector-missing',
      'breadcrumb-tab-sync',
    ]);
    expect(cleanAudit.violations.filter((v) => cat8Set.has(v.category))).toEqual([]);
  });

  test('Category 8 R2 (#1261): rejects missing BMS selectors, 1px overflow/subpixel width, compact thead-trapped help, and Configuration breadcrumb parent/object drift', () => {
    const mockBox = (selector, { left = 10, top = 10, w, h = 20, cw = w, sw = w }) => {
      const el = document.querySelector(selector);
      mockRect(el, { left, top, right: left + w, bottom: top + h });
      Object.defineProperty(el, 'clientWidth', { configurable: true, value: cw });
      Object.defineProperty(el, 'scrollWidth', { configurable: true, value: sw });
      return el;
    };

    // 1. Strict BMS audit fails loudly when required selectors are missing (no silent pass)
    setupSyntheticDom({
      vw: 1440,
      vh: 900,
      html: `<div class="comm-master-detail"></div>`,
    });
    const missingAudit = auditDomHardAssertions({
      doc: document,
      win: window,
      fixtureId: 'communication/bms-prefix-first-timeout',
    });
    expect(
      missingAudit.violations.filter((v) => v.category === 'comm-matrix-selector-missing').length,
    ).toBeGreaterThanOrEqual(5);

    // 2. 1px overflow (no +1 tolerance), subpixel 72.4px width, table hscroll, clipped pos cell, and compact thead-trapped help ALL fail
    setupSyntheticDom({
      vw: 1280,
      vh: 800,
      html: `
        <div class="comm-master-detail">
          <table><tbody>
            <tr class="comm-master-row" data-testid="row-1">
              <td>
                <div class="comm-master-row-top">
                  <span class="cell-ellipsis" data-testid="name-1px">BMS_2D5Pdu</span>
                  <div class="comm-master-row-right">
                    <input class="cell-input comm-master-id-input" data-testid="id-72-4" value="0x2D5" />
                  </div>
                </div>
              </td>
            </tr>
          </tbody></table>
          <section data-testid="comm-detail-pane">
            <div class="comm-signals-table-wrap" data-testid="wrap-1px">
              <table class="comm-signals-table has-first-timeout" style="display: block;">
                <thead>
                  <tr><th><button type="button" data-testid="comm-first-timeout-help">?</button></th></tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <button class="select-trigger comm-select-endian">
                        <span class="select-trigger-value" data-testid="motorola-1px">Motorola (BE)</span>
                      </button>
                    </td>
                    <td class="comm-sig-pos-cell" data-testid="pos-clipped">Byte 0.7</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      `,
    });
    mockBox('[data-testid="row-1"]', { w: 280, h: 36 });
    mockBox('[data-testid="name-1px"]', { w: 120, cw: 120, sw: 121 });
    mockBox('[data-testid="id-72-4"]', { w: 72.4 });
    mockBox('[data-testid="comm-detail-pane"]', { w: 720, h: 300 });
    mockBox('[data-testid="wrap-1px"]', { left: 10, w: 700, h: 120, cw: 700, sw: 701 });
    mockBox('.comm-signals-table.has-first-timeout', { w: 700, h: 100 });
    mockBox('[data-testid="comm-first-timeout-help"]', { w: 18, h: 18 });
    mockBox('[data-testid="motorola-1px"]', { w: 75, cw: 75, sw: 76 });
    mockBox('[data-testid="pos-clipped"]', { left: 660, w: 70, cw: 70, sw: 70 });

    const strictFail = auditDomHardAssertions({ doc: document, win: window });
    const strictCats = strictFail.violations.map((v) => v.category);
    expect(strictCats).toContain('comm-frame-id-width');
    expect(strictCats).toContain('comm-frame-name-crushed');
    expect(strictCats).toContain('comm-endian-truncated');
    expect(strictCats).toContain('comm-table-hscroll');
    expect(strictCats).toContain('comm-pos-cell-clipped');
    expect(strictCats).toContain('comm-first-timeout-help-missing');

    for (const [present, missing] of [
      ['Motorola (BE)', 'Intel (LE)'],
      ['Intel (LE)', 'Motorola (BE)'],
    ]) {
      document.querySelector('[data-testid="motorola-1px"]').textContent = present;
      const issues = auditDomHardAssertions({
        doc: document,
        win: window,
        requireCommMatrixAudit: true,
      }).violations.filter(
        (v) =>
          v.selector.includes('comm-select-endian') &&
          v.category === 'comm-matrix-selector-missing',
      );
      expect(issues).toHaveLength(1);
      expect(issues[0].message).toContain(missing);
    }

    // Moving the single help button out of clipped thead into the guidance bar satisfies compact layout
    const guidanceBar = document.createElement('div');
    guidanceBar.setAttribute('data-testid', 'comm-first-timeout-guidance');
    const movedHelp = document.querySelector('[data-testid="comm-first-timeout-help"]');
    guidanceBar.appendChild(movedHelp);
    document.querySelector('[data-testid="comm-detail-pane"]').prepend(guidanceBar);
    mockBox('[data-testid="comm-first-timeout-guidance"]', { w: 700, h: 22 });
    mockBox('[data-testid="comm-first-timeout-help"]', { w: 18, h: 18 });
    const compactFixed = auditDomHardAssertions({ doc: document, win: window });
    expect(
      compactFixed.violations.filter((v) => v.category === 'comm-first-timeout-help-missing'),
    ).toEqual([]);

    // 3. Real Configuration tab ID (`documents-tab-configuration-` + `data-doc-kind="configuration"`)
    //    passes for unselected & deep selected object, and rejects wrong parent or stale leaf
    setupSyntheticDom({
      vw: 1280,
      vh: 800,
      html: `
        <nav data-testid="breadcrumb-bar" class="breadcrumb-bar">
          <span class="crumb-active" data-testid="cfg-active">配置对象</span>
        </nav>
        <div class="document-tabs">
          <button role="tab" id="documents-tab-configuration-" data-doc-kind="configuration" aria-selected="true">配置对象</button>
        </div>
      `,
    });
    mockBox('[data-testid="breadcrumb-bar"]', { w: 320, h: 28 });
    mockBox('[data-testid="cfg-active"]', { w: 80, h: 24 });
    mockBox('#documents-tab-configuration-', { w: 96, h: 28 });
    expect(
      auditDomHardAssertions({ doc: document, win: window }).violations.filter(
        (v) => v.category === 'breadcrumb-tab-sync',
      ),
    ).toEqual([]);

    // Stale object leaf without Configuration parent MUST fail
    document.querySelector('[data-testid="cfg-active"]').textContent = 'WheelSpeed';
    expect(
      auditDomHardAssertions({ doc: document, win: window }).violations.filter(
        (v) => v.category === 'breadcrumb-tab-sync',
      ),
    ).toHaveLength(1);

    // Wrong parent ("架构全景" > "WheelSpeed") MUST fail
    const parentBtn = document.createElement('button');
    parentBtn.className = 'crumb-btn';
    parentBtn.textContent = '架构全景';
    document
      .querySelector('[data-testid="breadcrumb-bar"]')
      .insertBefore(parentBtn, document.querySelector('[data-testid="cfg-active"]'));
    mockBox('.crumb-btn', { w: 80, h: 24 });
    expect(
      auditDomHardAssertions({ doc: document, win: window }).violations.filter(
        (v) => v.category === 'breadcrumb-tab-sync',
      ),
    ).toHaveLength(1);

    // Correct parent ("配置对象" > "WheelSpeed") PASSES
    parentBtn.textContent = '配置对象';
    expect(
      auditDomHardAssertions({ doc: document, win: window }).violations.filter(
        (v) => v.category === 'breadcrumb-tab-sync',
      ),
    ).toEqual([]);
  });

  test('Category 9 G2 (#1275): rejects left accent stripes via box-shadow inset 2px, asymmetric border-left, ::before bar, and :hover rules while allowing uniform 1px boxes', () => {
    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <style>
          .g2-hover-shadow:hover { box-shadow: inset 2px 0 0 rgb(137, 84, 7); }
          .g2-hover-border:hover { border-left: 3px solid rgb(167, 31, 72); }
          .g2-pseudo-bar::before {
            content: '';
            position: absolute;
            left: 0;
            top: 0;
            bottom: 0;
            width: 3px;
            background-color: rgb(246, 200, 121);
          }
          .g2-status-dot::before {
            content: '';
            position: absolute;
            left: 2px;
            top: 8px;
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background-color: rgb(18, 99, 63);
          }
        </style>
        <div
          class="autra-card gw-item-card is-selected"
          data-testid="bad-inset-author-order"
          style="box-shadow: inset 2px 0 0 rgb(246, 200, 121);"
        >Selected source</div>
        <div
          class="autra-card gw-item-card is-selected-target"
          data-testid="bad-inset-chromium-order"
          style="box-shadow: rgb(112, 221, 218) 2px 0px 0px 0px inset;"
        >Selected target</div>
        <div
          class="autra-card gw-item-card has-error"
          data-testid="bad-border-left"
          style="border-top: 1px solid rgb(59, 71, 91); border-left: 3px solid rgb(167, 31, 72);"
        >Error card</div>
        <div
          class="autra-banner gw-notice-strip g2-pseudo-bar"
          data-testid="bad-pseudo-left-bar"
          style="position: relative;"
        >Pseudo bar notice</div>
        <div
          class="autra-card gw-item-card g2-hover-shadow"
          data-testid="bad-hover-shadow"
        >Hover shadow card</div>
        <div
          class="autra-card gw-item-card g2-hover-border"
          data-testid="bad-hover-border"
        >Hover border card</div>
        <div
          class="autra-card gw-item-card is-selected"
          data-testid="good-uniform-inset"
          style="box-shadow: inset 0 0 0 1px rgb(246, 200, 121);"
        >Healthy uniform 1px inset</div>
        <div
          class="autra-card gw-item-card"
          data-testid="good-uniform-border"
          style="border: 1px solid rgb(59, 71, 91);"
        >Healthy uniform 1px border</div>
        <div
          class="autra-card gw-item-card"
          data-testid="good-bottom-tab"
          style="box-shadow: inset 0 -2px 0 rgb(246, 200, 121);"
        >Bottom underline only</div>
        <div
          class="autra-banner g2-status-dot"
          data-testid="good-small-dot"
          style="position: relative;"
        >Small circular dot</div>
      `,
    });

    for (const tid of [
      'bad-inset-author-order',
      'bad-inset-chromium-order',
      'bad-border-left',
      'bad-pseudo-left-bar',
      'bad-hover-shadow',
      'bad-hover-border',
      'good-uniform-inset',
      'good-uniform-border',
      'good-bottom-tab',
      'good-small-dot',
    ]) {
      mockRect(document.querySelector(`[data-testid="${tid}"]`), {
        left: 10,
        top: 10,
        right: 310,
        bottom: 58,
      });
    }

    const audit = auditDomHardAssertions({ doc: document, win: window });
    const g2 = audit.violations.filter((v) => v.category === 'left-accent-stripe');
    const flaggedSelectors = g2.map((v) => v.selector);

    expect(flaggedSelectors).toContain('div[data-testid="bad-inset-author-order"]');
    expect(flaggedSelectors).toContain('div[data-testid="bad-inset-chromium-order"]');
    expect(flaggedSelectors).toContain('div[data-testid="bad-border-left"]');
    expect(flaggedSelectors).toContain('div[data-testid="bad-pseudo-left-bar"]::before');
    expect(flaggedSelectors).toContain('div[data-testid="bad-hover-shadow"]:hover');
    expect(flaggedSelectors).toContain('div[data-testid="bad-hover-border"]:hover');

    // Healthy uniform 1px inset, uniform 1px border, bottom-only tab bar, and 6x6 dot MUST pass
    expect(flaggedSelectors.some((s) => s.includes('good-uniform-inset'))).toBe(false);
    expect(flaggedSelectors.some((s) => s.includes('good-uniform-border'))).toBe(false);
    expect(flaggedSelectors.some((s) => s.includes('good-bottom-tab'))).toBe(false);
    expect(flaggedSelectors.some((s) => s.includes('good-small-dot'))).toBe(false);
    expect(g2).toHaveLength(6);

    // Also verify the live Chromium getComputedStyle(el, '::before') path directly
    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `<div class="autra-card" data-testid="live-pseudo-bar">Live pseudo bar</div>`,
    });
    const liveCard = document.querySelector('[data-testid="live-pseudo-bar"]');
    mockRect(liveCard, { left: 10, top: 10, right: 310, bottom: 58 });
    const fakeWin = {
      innerWidth: 1080,
      innerHeight: 720,
      getComputedStyle: (el, pseudo) => {
        if (el === liveCard && pseudo === '::before') {
          return {
            content: '""',
            display: 'block',
            visibility: 'visible',
            opacity: '1',
            position: 'absolute',
            left: '0px',
            right: 'auto',
            top: '0px',
            bottom: '0px',
            width: '3px',
            height: '48px',
            backgroundColor: 'rgb(246, 200, 121)',
            backgroundImage: 'none',
            borderLeftWidth: '0px',
            borderLeftStyle: 'none',
            borderLeftColor: 'transparent',
          };
        }
        return window.getComputedStyle(el);
      },
    };
    const liveAudit = auditDomHardAssertions({
      doc: document,
      win: fakeWin,
      enablePseudoComputedStyle: true,
    });
    expect(
      liveAudit.violations
        .filter((v) => v.category === 'left-accent-stripe')
        .map((v) => v.selector),
    ).toContain('div[data-testid="live-pseudo-bar"]::before');
  });

  test('Category 9 G2 R2 (#1275 P2-2): catches left accent stripes on internal selection buttons and list rows (.gw-item-select, .gen-list-row, .asm-port-row) while passing uniform controls', () => {
    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <style>
          .gw-item-select[aria-pressed="true"] { box-shadow: red 2px 0 0 inset; }
          .gen-list-row[aria-current="true"] { box-shadow: inset 2px 0 0 red; }
          .asm-port-row.is-selected { border-left: 3px solid red; }
        </style>
        <div class="autra-card gw-item-card" data-testid="wrapper-card">
          <button
            type="button"
            class="gw-item-select"
            aria-pressed="true"
            data-testid="bad-gw-select-btn"
          >Route A</button>
        </div>
        <button
          type="button"
          class="gen-list-row"
          aria-current="true"
          data-testid="bad-gen-list-row"
        >CanIf.c</button>
        <div class="asm-port-row is-selected" data-testid="bad-asm-port-row">Port_Speed</div>
        <button
          type="button"
          class="gw-item-select"
          aria-pressed="false"
          data-testid="good-gw-select-btn"
          style="box-shadow: inset 0 0 0 1px rgb(246, 200, 121);"
        >Route B</button>
        <button
          type="button"
          class="gen-list-row"
          aria-current="false"
          data-testid="good-gen-list-row"
          style="border: 1px solid rgb(59, 71, 91);"
        >Com.c</button>
        <div
          class="asm-port-row"
          data-testid="good-asm-port-row"
          style="border: 1px solid rgb(59, 71, 91);"
        >Port_Torque</div>
      `,
    });

    for (const tid of [
      'wrapper-card',
      'bad-gw-select-btn',
      'bad-gen-list-row',
      'bad-asm-port-row',
      'good-gw-select-btn',
      'good-gen-list-row',
      'good-asm-port-row',
    ]) {
      mockRect(document.querySelector(`[data-testid="${tid}"]`), {
        left: 10,
        top: 10,
        right: 260,
        bottom: 46,
      });
    }

    const g2 = auditDomHardAssertions({ doc: document, win: window }).violations.filter(
      (v) => v.category === 'left-accent-stripe',
    );
    const selectors = g2.map((v) => v.selector);

    expect(selectors).toContain('button[data-testid="bad-gw-select-btn"]');
    expect(selectors).toContain('button[data-testid="bad-gen-list-row"]');
    expect(selectors).toContain('div[data-testid="bad-asm-port-row"]');
    // Violations point to the actual painting elements, not outer wrapper or clean siblings
    expect(selectors).not.toContain('div[data-testid="wrapper-card"]');
    expect(selectors.some((s) => s.includes('good-'))).toBe(false);
    expect(g2).toHaveLength(3);
  });

  test('Category 9 G2 R2 (#1275 P2-3): audits 5th card CSS-var hover shadow, independent hover pseudo-element, li/option candidates, and reports CDP failures loudly', async () => {
    // 1. 5th .gw-item-card using :hover { box-shadow: var(--edge) }, independent hover ::before,
    //    plus li and [role="option"] candidates (no 4-item cap)
    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <style>
          :root { --edge: inset 2px 0 0 rgb(255, 0, 0); }
          .card-5:hover { box-shadow: var(--edge); }
          .indep-pseudo::before {
            content: '';
            position: absolute;
            left: 0;
            top: 0;
            bottom: 0;
            width: 3px;
            background: transparent;
          }
          .indep-pseudo:hover::before {
            background: rgb(255, 0, 0);
          }
          li.bad-li:hover { box-shadow: inset 3px 0 0 rgb(255, 0, 0); }
          [role="option"].bad-opt:hover { border-left: 3px solid rgb(255, 0, 0); }
        </style>
        <div class="autra-card gw-item-card" data-testid="card-1">1</div>
        <div class="autra-card gw-item-card" data-testid="card-2">2</div>
        <div class="autra-card gw-item-card" data-testid="card-3">3</div>
        <div class="autra-card gw-item-card" data-testid="card-4">4</div>
        <div class="autra-card gw-item-card card-5" data-testid="card-5">5</div>
        <div class="autra-card indep-pseudo" data-testid="card-indep-pseudo" style="position: relative;">6</div>
        <ul><li class="bad-li" data-testid="item-li">List row</li></ul>
        <div role="option" class="bad-opt" data-testid="item-option">Option row</div>
      `,
    });

    for (const tid of [
      'card-1',
      'card-2',
      'card-3',
      'card-4',
      'card-5',
      'card-indep-pseudo',
      'item-li',
      'item-option',
    ]) {
      mockRect(document.querySelector(`[data-testid="${tid}"]`), {
        left: 10,
        top: 10,
        right: 310,
        bottom: 58,
      });
    }

    const jsdomG2 = auditDomHardAssertions({ doc: document, win: window }).violations.filter(
      (v) => v.category === 'left-accent-stripe',
    );
    const jsdomSelectors = jsdomG2.map((v) => v.selector);
    expect(jsdomSelectors).toContain('div[data-testid="card-5"]:hover');
    expect(jsdomSelectors).toContain('div[data-testid="card-indep-pseudo"]:hover::before');
    expect(jsdomSelectors).toContain('li[data-testid="item-li"]:hover');
    expect(jsdomSelectors).toContain('div[data-testid="item-option"]:hover');
    // Independent resting ::before (transparent) must NOT be falsely flagged
    expect(jsdomSelectors).not.toContain('div[data-testid="card-indep-pseudo"]::before');

    // 2. Verify runDomHardAssertions CDP path forces hover on ALL 8 marked targets (no 4-item cap)
    //    and reports the 5th-card violation via computed hover pass
    let detached = false;
    const forcedSet = new Set();
    const fakeCdpOk = {
      send: async (method, params = {}) => {
        if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
        if (method === 'DOM.querySelectorAll') {
          expect(params.selector).toBe('[data-g2-hover-target="1"]');
          return { nodeIds: [11, 12, 13, 14, 15, 16, 17, 18] };
        }
        if (method === 'CSS.forcePseudoState') {
          if (params.forcedPseudoClasses.includes('hover')) forcedSet.add(params.nodeId);
          else forcedSet.delete(params.nodeId);
          return {};
        }
        return {};
      },
      detach: async () => {
        detached = true;
      },
    };
    let evalPass = 0;
    const fakePageOk = {
      context: () => ({ newCDPSession: async () => fakeCdpOk }),
      evaluate: async (_fn, arg) => {
        evalPass += 1;
        if (evalPass === 1) {
          expect(arg.skipStaticCssomG2).toBe(true);
          expect(arg.markHoverTargets).toBe(true);
          expect(arg.leftAccentSelectors).toEqual(LEFT_ACCENT_AUDIT_SELECTORS);
          return {
            viewport: { width: 1080, height: 720 },
            testbenchMonitorTop: null,
            hoverTargetCount: 8,
            hoverGroups: Array(8).fill(0),
            violations: [],
          };
        }
        if (evalPass === 2) {
          expect(arg.onlyG2LeftAccent).toBe(true);
          expect(arg.skipStaticCssomG2).toBe(true);
          expect(forcedSet.size).toBe(8);
          return {
            viewport: { width: 1080, height: 720 },
            testbenchMonitorTop: null,
            hoverTargetCount: 8,
            hoverGroups: Array(8).fill(0),
            violations: [
              {
                category: 'left-accent-stripe',
                selector: 'div[data-testid="card-5"]',
                message: 'Forbidden left inset box-shadow accent stripe',
              },
            ],
          };
        }
        return undefined;
      },
    };
    const okResult = await runDomHardAssertions(fakePageOk);
    expect(okResult.violations).toHaveLength(1);
    expect(okResult.violations[0].selector).toBe('div[data-testid="card-5"]');
    expect(okResult.violations[0].message).toContain('[hover-computed]');
    expect(forcedSet.size).toBe(0);
    expect(detached).toBe(true);

    // 3. CDP forcePseudoState rejection on node #2 must surface g2-hover-audit-error (never silent green),
    //    only clear node #1 (which actually succeeded), clear hover-target attrs, and detach CDP
    const clearedIds = [];
    let failedDetached = false;
    let cleanupAttrRan = false;
    const fakeCdpFail = {
      send: async (method, params = {}) => {
        if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
        if (method === 'DOM.querySelectorAll') return { nodeIds: [101, 102, 103] };
        if (method === 'CSS.forcePseudoState') {
          if (params.forcedPseudoClasses.length === 0) {
            clearedIds.push(params.nodeId);
            return {};
          }
          if (params.nodeId === 102) {
            throw new Error('Protocol error forcing hover on node 102');
          }
          return {};
        }
        return {};
      },
      detach: async () => {
        failedDetached = true;
      },
    };
    let failEvalCount = 0;
    const fakePageFail = {
      context: () => ({ newCDPSession: async () => fakeCdpFail }),
      evaluate: async () => {
        failEvalCount += 1;
        if (failEvalCount === 1) {
          return {
            viewport: { width: 1080, height: 720 },
            testbenchMonitorTop: null,
            hoverTargetCount: 3,
            hoverGroups: Array(3).fill(0),
            violations: [],
          };
        }
        cleanupAttrRan = true;
        return undefined;
      },
    };
    const failResult = await runDomHardAssertions(fakePageFail);
    expect(failResult.violations.some((v) => v.category === 'g2-hover-audit-error')).toBe(true);
    expect(failResult.violations[0].message).toContain('102');
    expect(clearedIds).toEqual([101]);
    expect(cleanupAttrRan).toBe(true);
    expect(failedDetached).toBe(true);

    // 4. Transient stale nodeId (e.g. auto-dismissing toast) retries once on live DOM cleanly,
    //    clearing partial forced state and still catching real hover violations
    const retryCleared = [];
    let queryCount = 0;
    const fakeCdpTransient = {
      send: async (method, params = {}) => {
        if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
        if (method === 'DOM.querySelectorAll') {
          queryCount += 1;
          return { nodeIds: queryCount === 1 ? [201, 202] : [301, 302] };
        }
        if (method === 'CSS.forcePseudoState') {
          if (params.forcedPseudoClasses.length === 0) {
            retryCleared.push(params.nodeId);
            return {};
          }
          if (params.nodeId === 202) {
            throw new Error('Could not find node with given id');
          }
          return {};
        }
        return {};
      },
      detach: async () => {},
    };
    let retryEvalCount = 0;
    const fakePageTransient = {
      context: () => ({ newCDPSession: async () => fakeCdpTransient }),
      evaluate: async (_fn, arg) => {
        retryEvalCount += 1;
        if (retryEvalCount === 1) {
          return {
            viewport: { width: 1080, height: 720 },
            testbenchMonitorTop: null,
            hoverTargetCount: 2,
            hoverGroups: Array(2).fill(0),
            violations: [],
          };
        }
        if (retryEvalCount === 2) {
          expect(arg.markHoverTargets).toBe(true);
          return {
            viewport: { width: 1080, height: 720 },
            testbenchMonitorTop: null,
            hoverTargetCount: 2,
            hoverGroups: Array(2).fill(0),
            violations: [],
          };
        }
        if (retryEvalCount === 3) {
          return {
            viewport: { width: 1080, height: 720 },
            testbenchMonitorTop: null,
            hoverTargetCount: 2,
            hoverGroups: Array(2).fill(0),
            violations: [
              {
                category: 'left-accent-stripe',
                selector: 'div[data-testid="card-5"]',
                message: 'Forbidden left inset box-shadow accent stripe',
              },
            ],
          };
        }
        return undefined;
      },
    };
    const retryResult = await runDomHardAssertions(fakePageTransient);
    expect(retryResult.violations.some((v) => v.category === 'g2-hover-audit-error')).toBe(false);
    expect(retryResult.violations).toHaveLength(1);
    expect(retryResult.violations[0].selector).toBe('div[data-testid="card-5"]');
    expect(retryCleared).toEqual([201, 302, 301]);
  });

  test('G2 default audit covers dialog and settings candidates without explicit selectors', () => {
    setupSyntheticDom({
      html: `<section class="workbench-dialog project-preview-dialog">
      <footer></footer><div class="arch-instance-picker-item"></div>
      <div class="settings-tool-row"></div><div class="doctor-tool-row"></div>
      <dl class="preview-slot-dl"></dl>
      <table class="change-preview-table"><tbody><tr></tr></tbody></table>
      <div class="vcv-row"></div></section>`,
    });
    const targets = document.querySelectorAll(LEFT_ACCENT_AUDIT_SELECTORS.join(','));
    expect(targets).toHaveLength(8);
    for (const el of targets) {
      mockRect(el, { left: 0, top: 0, right: 240, bottom: 42 });
      el.style.borderLeft = '3px solid red';
    }
    const audit = auditDomHardAssertions({ onlyG2LeftAccent: true });
    expect(audit.violations.filter((v) => v.category === 'left-accent-stripe')).toHaveLength(8);
  });

  test.each(['nested', 'adjacent', 'partial', 'replaced'])(
    'G2 rejects %s hover regressions',
    async (mode) => {
      setupSyntheticDom({
        html:
          mode === 'adjacent'
            ? '<div class="autra-card"></div><button class="autra-card">Next</button>'
            : '<div class="autra-card"><button class="gw-item-select">Child</button></div>',
      });
      const box = { left: 0, top: 0, right: 240, bottom: 42 };
      mockRect(document.querySelector('.autra-card'), box);
      mockRect(document.querySelector('button'), box);
      const stripe = mode === 'nested' || mode === 'adjacent';
      const forced = new Set();
      let queries = 0;
      const cdp = {
        send: async (method, params) => {
          if (method === 'DOM.getDocument') return { root: { nodeId: 1 } };
          if (method === 'DOM.querySelectorAll') {
            queries++;
            const marked = document.querySelectorAll(params.selector);
            expect(marked).toHaveLength(2);
            if (mode === 'partial') marked[1].removeAttribute('data-g2-hover-target');
            return {
              nodeIds: Array.from(document.querySelectorAll(params.selector), (_, i) => i + 1),
            };
          }
          if (method === 'CSS.forcePseudoState') {
            if (params.forcedPseudoClasses.length) forced.add(params.nodeId);
            else forced.delete(params.nodeId);
            const child = document.querySelector('button');
            if (mode === 'replaced' && forced.has(1)) {
              const replacement = document.createElement('button');
              replacement.className = child.className;
              mockRect(replacement, box);
              child.replaceWith(replacement);
            }
            // Only the first candidate may be hovered for the stripe to appear.
            const target = mode === 'adjacent' ? child.previousElementSibling : child;
            target.style.borderLeft =
              stripe && forced.has(1) && !forced.has(2) ? '3px solid red' : '';
          }
        },
        detach: async () => {},
      };
      const result = await runDomHardAssertions({
        context: () => ({ newCDPSession: async () => cdp }),
        evaluate: async (fn, opts) => fn(opts),
      });
      expect(result.violations.map((v) => v.category)).toEqual([
        stripe ? 'left-accent-stripe' : 'g2-hover-audit-error',
      ]);
      expect(queries).toBe(stripe ? 1 : 2);
      expect(forced.size).toBe(0);
    },
  );

  test('Category 9 G2 R2 (#1275 P2-4): ignores @media print, disabled sheets, overridden ::before { display: none }, and full-box :hover borders while still catching active regressions', () => {
    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <style id="disabled-sheet">
          .clean-disabled-card:hover { box-shadow: inset 2px 0 0 rgb(255, 0, 0); }
        </style>
        <style>
          @media print {
            .clean-print-card::before {
              content: '';
              position: absolute;
              left: 0;
              top: 0;
              bottom: 0;
              width: 3px;
              background: rgb(255, 0, 0);
            }
            .clean-print-card:hover {
              box-shadow: inset 2px 0 0 rgb(255, 0, 0);
            }
          }
          @media screen {
            .bad-screen-card::before {
              content: '';
              position: absolute;
              left: 0;
              top: 0;
              bottom: 0;
              width: 3px;
              background: rgb(255, 0, 0);
            }
          }
          .clean-overridden-pseudo::before {
            content: '';
            position: absolute;
            left: 0;
            top: 0;
            bottom: 0;
            width: 3px;
            background: rgb(255, 0, 0);
          }
          .clean-overridden-pseudo::before {
            display: none;
          }
          .bad-active-pseudo::before {
            content: '';
            position: absolute;
            left: 0;
            top: 0;
            bottom: 0;
            width: 3px;
            background: rgb(255, 0, 0);
          }
          .clean-fullbox-hover {
            border: 2px solid transparent;
          }
          .clean-fullbox-hover:hover {
            border-left-width: 2px;
            border-color: rgb(25, 91, 181);
          }
          .bad-asym-hover {
            border: 1px solid rgb(59, 71, 91);
          }
          .bad-asym-hover:hover {
            border-left-width: 3px;
            border-left-color: rgb(167, 31, 72);
          }
        </style>
        <div class="autra-card clean-disabled-card" data-testid="clean-disabled-card">Disabled sheet</div>
        <div class="autra-card clean-print-card" data-testid="clean-print-card" style="position: relative;">Print only</div>
        <div class="autra-card clean-overridden-pseudo" data-testid="clean-overridden-pseudo" style="position: relative;">Overridden pseudo</div>
        <div class="autra-card clean-fullbox-hover" data-testid="clean-fullbox-hover" style="border: 2px solid transparent;">Fullbox hover</div>
        <div class="autra-card bad-screen-card" data-testid="bad-screen-card" style="position: relative;">Active screen pseudo</div>
        <div class="autra-card bad-active-pseudo" data-testid="bad-active-pseudo" style="position: relative;">Active pseudo</div>
        <div class="autra-card bad-asym-hover" data-testid="bad-asym-hover" style="border: 1px solid rgb(59, 71, 91);">Asymmetric hover</div>
      `,
    });

    const disabledStyleEl = document.getElementById('disabled-sheet');
    if (disabledStyleEl?.sheet) {
      disabledStyleEl.sheet.disabled = true;
    }

    for (const tid of [
      'clean-disabled-card',
      'clean-print-card',
      'clean-overridden-pseudo',
      'clean-fullbox-hover',
      'bad-screen-card',
      'bad-active-pseudo',
      'bad-asym-hover',
    ]) {
      mockRect(document.querySelector(`[data-testid="${tid}"]`), {
        left: 10,
        top: 10,
        right: 310,
        bottom: 58,
      });
    }

    const g2 = auditDomHardAssertions({ doc: document, win: window }).violations.filter(
      (v) => v.category === 'left-accent-stripe',
    );
    const selectors = g2.map((v) => v.selector);

    // All 4 healthy counterexamples (disabled sheet, @media print, overridden ::before, full-box :hover) MUST pass
    expect(selectors.some((s) => s.includes('clean-'))).toBe(false);
    // All 3 active negative counterexamples MUST be caught
    expect(selectors).toContain('div[data-testid="bad-screen-card"]::before');
    expect(selectors).toContain('div[data-testid="bad-active-pseudo"]::before');
    expect(selectors).toContain('div[data-testid="bad-asym-hover"]:hover');
    expect(g2).toHaveLength(3);
  });

  test('Gate G6 & Category 10 (#1281): rejects untagged SourceEntry standing slots, multiline retained note, expanded DBC warning wall, and missing directory placeholder', () => {
    const mockBox = (selector, { left = 10, top = 10, w = 240, h = 20, cw = w, sw = w }) => {
      const el = document.querySelector(selector);
      mockRect(el, { left, top, right: left + w, bottom: top + h });
      Object.defineProperty(el, 'clientWidth', { configurable: true, value: cw });
      Object.defineProperty(el, 'scrollWidth', { configurable: true, value: sw });
      return el;
    };

    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <div class="start-page">
          <header>
            <h1>工程来源</h1>
            <p data-testid="untagged-retained">新工程就绪前保持当前工程打开。</p>
          </header>
          <header class="autra-page-header welcome-hero">
            <div><p data-testid="untagged-hero-subtitle">车控基础软件与虚拟 ECU 工作台</p></div>
          </header>
          <div class="welcome-demo-copy">
            <p data-testid="untagged-demo-desc">在测试台试用 CAN 信号和 UDS 诊断</p>
          </div>
          <div class="boundary-sim-note">
            <p data-testid="untagged-boundary-note">Host SIL 仿真，MCU 电气和实时性需实机验证</p>
          </div>
        </div>
      `,
    });
    mockBox('[data-testid="untagged-retained"]', { top: 40, w: 260, h: 18 });
    mockBox('[data-testid="untagged-hero-subtitle"]', { top: 70, w: 260, h: 18 });
    mockBox('[data-testid="untagged-demo-desc"]', { top: 100, w: 260, h: 18 });
    mockBox('[data-testid="untagged-boundary-note"]', { top: 130, w: 260, h: 18 });

    const untaggedAudit = auditDomHardAssertions({
      doc: document,
      win: window,
      fixtureId: 'source-entry/in-tab',
      standingKeys: [
        'editor.source.retained',
        'editor.source.subtitle',
        'editor.source.demoDesc',
        'editor.source.boundaryReadonly',
      ],
    });
    const unclassifiedSelectors = untaggedAudit.violations
      .filter((v) => v.category === 'unclassified-copy-slot')
      .map((v) => v.selector);
    expect(unclassifiedSelectors).toContain('p[data-testid="untagged-retained"]');
    expect(unclassifiedSelectors).toContain('p[data-testid="untagged-hero-subtitle"]');
    expect(unclassifiedSelectors).toContain('p[data-testid="untagged-demo-desc"]');
    expect(unclassifiedSelectors).toContain('p[data-testid="untagged-boundary-note"]');

    const retained = document.querySelector('[data-testid="untagged-retained"]');
    retained.setAttribute('data-copy-role', 'standing');
    retained.setAttribute('data-copy-key', 'editor.source.retained');
    document
      .querySelector('[data-testid="untagged-hero-subtitle"]')
      .setAttribute('data-copy-role', 'standing');
    document
      .querySelector('[data-testid="untagged-hero-subtitle"]')
      .setAttribute('data-copy-key', 'editor.source.subtitle');
    document
      .querySelector('[data-testid="untagged-demo-desc"]')
      .setAttribute('data-copy-role', 'standing');
    document
      .querySelector('[data-testid="untagged-demo-desc"]')
      .setAttribute('data-copy-key', 'editor.source.demoDesc');
    document
      .querySelector('[data-testid="untagged-boundary-note"]')
      .setAttribute('data-copy-role', 'standing');
    document
      .querySelector('[data-testid="untagged-boundary-note"]')
      .setAttribute('data-copy-key', 'editor.source.boundaryReadonly');

    const origCreateRange = document.createRange.bind(document);
    const prevCreateRange = document.createRange;
    let wrapRetained = false;
    document.createRange = () => {
      const range = origCreateRange();
      let selectedEl = null;
      const origSelect = range.selectNodeContents.bind(range);
      range.selectNodeContents = (node) => {
        selectedEl = node;
        return origSelect(node);
      };
      range.getClientRects = () => {
        if (wrapRetained && selectedEl === retained) {
          return [
            { left: 10, top: 40, right: 200, bottom: 58, width: 190, height: 18 },
            { left: 10, top: 60, right: 160, bottom: 78, width: 150, height: 18 },
          ];
        }
        return [{ left: 10, top: 40, right: 220, bottom: 58, width: 210, height: 18 }];
      };
      return range;
    };
    try {
      const cleanG6 = auditDomHardAssertions({
        doc: document,
        win: window,
        fixtureId: 'source-entry/in-tab',
        standingKeys: [
          'editor.source.retained',
          'editor.source.subtitle',
          'editor.source.demoDesc',
          'editor.source.boundaryReadonly',
        ],
      });
      expect(
        cleanG6.violations.filter((v) =>
          [
            'unclassified-copy-slot',
            'standing-copy-multiline',
            'standing-copy-unregistered-key',
          ].includes(v.category),
        ),
      ).toEqual([]);

      wrapRetained = true;
      const wrappedG6 = auditDomHardAssertions({
        doc: document,
        win: window,
        fixtureId: 'source-entry/in-tab',
        standingKeys: [
          'editor.source.retained',
          'editor.source.subtitle',
          'editor.source.demoDesc',
          'editor.source.boundaryReadonly',
        ],
      });
      expect(
        wrappedG6.violations
          .filter((v) => v.category === 'standing-copy-multiline')
          .map((v) => v.selector),
      ).toEqual(['p[data-testid="untagged-retained"]']);
    } finally {
      document.createRange = prevCreateRange;
    }

    setupSyntheticDom({
      vw: 1080,
      vh: 720,
      html: `
        <div class="welcome-scroll">
          <div class="dbc-inspection-card">
            <div class="dbc-findings dbc-findings-error" role="alert">
              <div class="dbc-findings-scroll" data-testid="bad-conflict-scroll">
                <ul class="dbc-findings-list"><li>Conflict</li></ul>
              </div>
            </div>
            <div class="disclosure" data-testid="dbc-unsupported-disclosure" data-open="true">
              <button class="disclosure-trigger" aria-expanded="true">DBC 提示与未支持项（38）</button>
              <div class="collapsible-grid" data-open="true">
                <div class="dbc-findings-scroll" data-testid="dbc-unsupported-scroll" tabindex="0"></div>
              </div>
            </div>
          </div>
          <div class="path-picker">
            <input class="path-picker-readonly" readonly value="" />
          </div>
          <div class="start-form-submit">
            <button class="autra-btn-primary">预览工程文件</button>
          </div>
        </div>
      `,
    });
    mockBox('.welcome-scroll', { top: 0, w: 900, h: 655 });
    mockBox('.dbc-inspection-card', { top: 40, w: 560, h: 1200 });
    mockBox('[data-testid="bad-conflict-scroll"]', { top: 50, w: 520, h: 240 });
    mockBox('.disclosure-trigger', { top: 300, w: 520, h: 30 });
    mockBox('.collapsible-grid', { top: 332, w: 520, h: 900 });
    mockBox('[data-testid="dbc-unsupported-scroll"]', { top: 334, w: 520, h: 220 });
    mockBox('.path-picker-readonly', { top: 1280, w: 460, h: 32 });
    mockBox('.start-form-submit button', { top: 1330, w: 120, h: 30 });

    const badOnboarding = auditDomHardAssertions({
      doc: document,
      win: window,
      fixtureId: 'source-entry/dbc-bms-warnings',
    });
    const onboardingViolations = badOnboarding.violations.filter(
      (v) => v.category === 'dbc-onboarding-layout',
    );
    expect(onboardingViolations.length).toBeGreaterThanOrEqual(8);
    expect(onboardingViolations.some((v) => v.message.includes('0ssw9k'))).toBe(true);
    expect(onboardingViolations.some((v) => v.message.includes('natural post-selection'))).toBe(
      true,
    );

    expect(onboardingViolations.some((v) => v.message.includes('Project name'))).toBe(true);
    document
      .querySelector('.welcome-scroll')
      .insertAdjacentHTML(
        'beforeend',
        '<section class="start-form-section"><div class="form-fields"><label>Project name<input autocomplete="off"></label></div></section>',
      );
    mockBox('.start-form-section input', { top: 380, w: 460, h: 32 });
    // Fix all issues (including W3C ACT 0ssw9k scroll attributes, collapsed inert scroll, and natural short scroll)
    const conflictScroll = document.querySelector('[data-testid="bad-conflict-scroll"]');
    conflictScroll.setAttribute('tabindex', '0');
    conflictScroll.setAttribute('role', 'region');
    conflictScroll.setAttribute('aria-label', '阻断性冲突（1）');
    mockBox('[data-testid="bad-conflict-scroll"]', { top: 50, w: 520, h: 120 });

    const disc = document.querySelector('[data-testid="dbc-unsupported-disclosure"]');
    disc.setAttribute('data-open', 'false');
    disc.querySelector('.disclosure-trigger').setAttribute('aria-expanded', 'false');
    const colGrid = document.querySelector('.collapsible-grid');
    colGrid.setAttribute('data-open', 'false');
    colGrid.setAttribute('inert', '');
    colGrid.setAttribute('aria-hidden', 'true');
    document.querySelector('[data-testid="dbc-unsupported-scroll"]').setAttribute('tabindex', '-1');
    document
      .querySelector('.path-picker-readonly')
      .setAttribute('placeholder', '请点击选择新工程目录');
    mockBox('.dbc-inspection-card', { top: 40, w: 560, h: 320 });
    mockBox('.collapsible-grid', { top: 300, w: 520, h: 0 });
    mockBox('.path-picker-readonly', { top: 440, w: 460, h: 32 });
    mockBox('.start-form-submit button', { top: 500, w: 120, h: 30 });

    mockBox('[data-testid="bad-conflict-scroll"]', { top: 50, w: 520, h: 180.25 });
    Object.defineProperty(conflictScroll, 'scrollWidth', { configurable: true, value: 521 });
    const strict = auditDomHardAssertions({
      doc: document,
      win: window,
      fixtureId: 'source-entry/dbc-bms-warnings',
    }).violations;
    expect(strict.some((v) => v.message.includes('180px cap'))).toBe(true);
    expect(strict.some((v) => v.message.includes('findings overflow horizontally'))).toBe(true);
    mockBox('[data-testid="bad-conflict-scroll"]', { top: 50, w: 520, h: 180 });
    Object.defineProperty(conflictScroll, 'scrollWidth', { configurable: true, value: 520 });
    const name = document.querySelector('.start-form-section input');
    for (const attr of ['disabled', 'readonly', 'hidden']) {
      name.setAttribute(attr, '');
      const invalid = auditDomHardAssertions({
        doc: document,
        win: window,
        fixtureId: 'source-entry/dbc-bms-warnings',
      });
      expect(
        invalid.violations.some((v) => v.message.includes('Project name')),
        attr,
      ).toBe(true);
      name.removeAttribute(attr);
    }
    const cleanOnboarding = auditDomHardAssertions({
      doc: document,
      win: window,
      fixtureId: 'source-entry/dbc-bms-warnings',
    });
    expect(
      cleanOnboarding.violations.filter((v) => v.category === 'dbc-onboarding-layout'),
    ).toEqual([]);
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

test('review asset allowlist serves valid static files, falls back for SPA routes, and blocks path traversal', () => {
  const root = makeTempDir();
  const build = path.join(root, 'dir');
  const assetsDir = path.join(build, 'assets');
  const siblingDir = path.join(root, 'dir-other');
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.mkdirSync(siblingDir, { recursive: true });

  const indexPath = path.join(build, 'index.html');
  const localAsset = path.join(build, 'asset.js');
  const nestedAsset = path.join(assetsDir, 'app.bundle.js');
  fs.writeFileSync(indexPath, '<!doctype html>');
  fs.writeFileSync(localAsset, 'local');
  fs.writeFileSync(nestedAsset, 'bundle');
  fs.writeFileSync(path.join(siblingDir, 'asset.js'), 'sibling');
  fs.writeFileSync(path.join(root, 'package.json'), '{"name":"outside"}');
  fs.writeFileSync(path.join(root, 'secret'), 'top-secret');

  const assetIndex = buildReviewAssetIndex(build);

  // Legitimate static asset hits (including query strings & fragments)
  expect(resolveReviewAsset(assetIndex, '/')).toBe(indexPath);
  expect(resolveReviewAsset(assetIndex, '/index.html')).toBe(indexPath);
  expect(resolveReviewAsset(assetIndex, '/asset.js?v=1')).toBe(localAsset);
  expect(resolveReviewAsset(assetIndex, '/assets/app.bundle.js#section')).toBe(nestedAsset);

  // SPA fallback & directory requests
  expect(resolveReviewAsset(assetIndex, '/workspace/diagnostics')).toBe(indexPath);
  expect(resolveReviewAsset(assetIndex, '/assets')).toBe(indexPath);
  expect(resolveReviewAsset(assetIndex, '/assets/')).toBe(indexPath);

  // Path traversal & malformed URL negative cases must fall back to index.html
  for (const traversalUrl of [
    '/../dir-other/asset.js',
    '/../package.json',
    '/%2e%2e/secret',
    '/%2e%2e%2fpackage.json',
    '/assets/../../secret',
    '/..\\package.json',
    '/%E0%A4%A',
  ]) {
    const resolved = resolveReviewAsset(assetIndex, traversalUrl);
    expect(resolved).toBe(indexPath);
    expect(resolved.startsWith(build + path.sep)).toBe(true);
  }

  // Static snapshot: files added after build indexing are never served dynamically
  fs.writeFileSync(path.join(build, 'late-added.js'), 'late');
  expect(resolveReviewAsset(assetIndex, '/late-added.js')).toBe(indexPath);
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

test('Category 10 (#1296): rejects faded ::placeholder opacity, Modern dark --accent-fg === --primary, and truncated preset card names', () => {
  const prevPreset = document.documentElement.dataset.themePreset;
  const prevTheme = document.documentElement.dataset.theme;
  const origGetComputedStyle = window.getComputedStyle.bind(window);
  try {
    document.documentElement.dataset.themePreset = 'modern';
    document.documentElement.dataset.theme = 'dark';
    document.documentElement.style.setProperty('--primary', '#0078d4');
    document.documentElement.style.setProperty('--accent-fg', '#0078d4');
    document.documentElement.style.setProperty('--border-control', '#868686');

    document.body.innerHTML = `
      <main>
        <input type="text" placeholder="Search..." data-testid="faded-ph" />
        <div class="appearance-preset-grid">
          <span class="appearance-preset-name" data-testid="clipped-preset">Graphite-Coral</span>
        </div>
      </main>
    `;
    const input = document.querySelector('[data-testid="faded-ph"]');
    const presetName = document.querySelector('[data-testid="clipped-preset"]');
    for (const el of [input, presetName]) {
      el.getBoundingClientRect = () => ({
        left: 10,
        top: 10,
        right: 110,
        bottom: 34,
        width: 100,
        height: 24,
        x: 10,
        y: 10,
        toJSON: () => ({}),
      });
    }
    Object.defineProperty(presetName, 'clientWidth', { configurable: true, value: 80 });
    Object.defineProperty(presetName, 'scrollWidth', { configurable: true, value: 110 });

    window.getComputedStyle = (el, pseudo) => {
      if (el === input && pseudo === '::placeholder') {
        return { opacity: '0.54' };
      }
      return origGetComputedStyle(el, pseudo);
    };

    const badAudit = auditDomHardAssertions({ doc: document, win: window });
    const themeViolations = badAudit.violations.filter(
      (v) => v.category === 'theme-computed-style',
    );
    expect(themeViolations).toHaveLength(3);
    expect(themeViolations.map((v) => v.selector)).toEqual([
      ':root',
      'input[data-testid="faded-ph"]::placeholder',
      'span[data-testid="clipped-preset"]',
    ]);

    // Fix all 3 -> 0 theme-computed-style violations (default Modern dark #0078d4 + #4daafc)
    document.documentElement.style.setProperty('--accent-fg', '#4daafc');
    Object.defineProperty(presetName, 'scrollWidth', { configurable: true, value: 80 });
    window.getComputedStyle = (el, pseudo) => {
      if (el === input && pseudo === '::placeholder') {
        return { opacity: '1' };
      }
      return origGetComputedStyle(el, pseudo);
    };
    const okAudit = auditDomHardAssertions({ doc: document, win: window });
    expect(okAudit.violations.filter((v) => v.category === 'theme-computed-style')).toEqual([]);

    // Valid high-contrast custom gold accent (#f6c879) where --accent-fg === --primary MUST PASS (>= 4.5:1)
    document.documentElement.style.setProperty('--primary', '#f6c879');
    document.documentElement.style.setProperty('--accent-fg', '#f6c879');
    document.documentElement.style.setProperty('--canvas', '#1f1f1f');
    document.documentElement.style.setProperty('--selection', '#39332a');
    const goldOk = auditDomHardAssertions({ doc: document, win: window });
    expect(goldOk.violations.filter((v) => v.category === 'theme-computed-style')).toEqual([]);

    // Low-contrast custom dark accent where --accent-fg === --primary MUST FAIL (< 4.5:1)
    document.documentElement.style.setProperty('--primary', '#1565c0');
    document.documentElement.style.setProperty('--accent-fg', '#1565c0');
    document.documentElement.style.setProperty('--selection', '#1e2732');
    const lowCustomBad = auditDomHardAssertions({ doc: document, win: window });
    expect(
      lowCustomBad.violations.filter((v) => v.category === 'theme-computed-style'),
    ).toHaveLength(1);

    // Missing required theme variable on themed :root MUST FAIL (never silently skip)
    document.documentElement.style.removeProperty('--accent-fg');
    const missingVarAudit = auditDomHardAssertions({ doc: document, win: window });
    expect(
      missingVarAudit.violations.filter((v) => v.category === 'theme-computed-style'),
    ).toHaveLength(1);
    expect(
      missingVarAudit.violations.find((v) => v.category === 'theme-computed-style')?.message,
    ).toContain('--accent-fg');
  } finally {
    window.getComputedStyle = origGetComputedStyle;
    document.documentElement.style.removeProperty('--primary');
    document.documentElement.style.removeProperty('--accent-fg');
    document.documentElement.style.removeProperty('--border-control');
    document.documentElement.style.removeProperty('--canvas');
    document.documentElement.style.removeProperty('--selection');
    if (prevPreset === undefined) delete document.documentElement.dataset.themePreset;
    else document.documentElement.dataset.themePreset = prevPreset;
    if (prevTheme === undefined) delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = prevTheme;
    document.body.innerHTML = '';
  }
});
