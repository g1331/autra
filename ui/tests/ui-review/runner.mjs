#!/usr/bin/env node
/**
 * Autra Single-Command UI Visual Diff & Core Task E2E Review Runner (#1128).
 *
 * Usage:
 *   npm run ui:review --prefix ui [-- --base <dir> --filter <view> --out <dir> --skip-e2e --only-e2e --concurrency <n>]
 *
 * All artifacts (screenshots, diffs, collage-changed.png, summary.json, report.html)
 * are strictly written to OS temp dir `/tmp/autra-ui-review-<stamp>/` (never into git).
 */
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { expandFixtureMatrix } from '../fixtures/ui-states/registry.mjs';
import { attachMockIpc } from '../fixtures/ui-states/mock-ipc-bridge.mjs';
import { buildAssertionVerdict, runDomHardAssertions } from './assertions.mjs';
import { buildChangedCollagePng, compareScreenshots } from './diff-and-collage.mjs';
import { generateReportHtml } from './report-html.mjs';
import { runCoreTaskE2E } from './e2e-tasks.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_ROOT = path.resolve(__dirname, '../..');

function parseArgs(argv) {
  const opts = {
    baseDir: null,
    filter: '',
    outDir: null,
    skipE2e: false,
    onlyE2e: false,
    concurrency: 4,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base' && argv[i + 1]) {
      opts.baseDir = path.resolve(argv[++i]);
    } else if (arg.startsWith('--base=')) {
      opts.baseDir = path.resolve(arg.slice('--base='.length));
    } else if (arg === '--filter' && argv[i + 1]) {
      opts.filter = argv[++i];
    } else if (arg.startsWith('--filter=')) {
      opts.filter = arg.slice('--filter='.length);
    } else if (arg === '--out' && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
    } else if (arg.startsWith('--out=')) {
      opts.outDir = path.resolve(arg.slice('--out='.length));
    } else if (arg === '--concurrency' && argv[i + 1]) {
      opts.concurrency = Math.max(1, Number.parseInt(argv[++i], 10) || 4);
    } else if (arg === '--skip-e2e') {
      opts.skipE2e = true;
    } else if (arg === '--only-e2e') {
      opts.onlyE2e = true;
    }
  }
  return opts;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function findChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) return defaultPath;
  } catch {
    // Fall back to cache scan below.
  }

  const cacheRoots = [
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'),
    process.env.PLAYWRIGHT_BROWSERS_PATH || '',
  ].filter(Boolean);

  for (const root of cacheRoots) {
    if (!fs.existsSync(root)) continue;
    const dirs = fs
      .readdirSync(root)
      .filter((d) => d.startsWith('chromium'))
      .sort()
      .reverse();
    for (const dir of dirs) {
      const candidates = [
        path.join(root, dir, 'chrome-linux64', 'chrome'),
        path.join(root, dir, 'chrome-linux', 'chrome'),
        path.join(root, dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        path.join(root, dir, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
        path.join(root, dir, 'chrome-win', 'chrome.exe'),
      ];
      for (const c of candidates) {
        if (fs.existsSync(c)) return c;
      }
    }
  }

  for (const sysPath of [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ]) {
    if (fs.existsSync(sysPath)) return sysPath;
  }
  return undefined;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function normalizeAssetLookupKey(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) {
    return '/index.html';
  }
  const pathOnly = rawUrl.split(/[?#]/, 1)[0];
  let decoded;
  try {
    decoded = decodeURIComponent(pathOnly);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return null;
  }
  if (decoded === '' || decoded === '/') {
    return '/index.html';
  }
  if (!decoded.startsWith('/')) {
    return null;
  }
  const segments = decoded.slice(1).split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return null;
  }
  return '/' + segments.join('/');
}

/**
 * Recursively enumerates regular files produced by `vite build` under `tmpBuildDir`
 * into a static read-only allowlist `Map<string, string>` (canonical URL path ->
 * pre-resolved absolute file path). HTTP handlers consult only this map so request
 * URLs never reach filesystem APIs.
 */
export function buildReviewAssetIndex(tmpBuildDir) {
  const rootDir = path.resolve(tmpBuildDir);
  const files = new Map();

  function walk(currentDir, urlPrefix) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const urlPath = `${urlPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(fullPath, urlPath);
      } else if (entry.isFile()) {
        files.set(urlPath, fullPath);
      }
    }
  }

  if (fs.existsSync(rootDir)) {
    walk(rootDir, '');
  }

  const fallbackPath = files.get('/index.html') ?? path.join(rootDir, 'index.html');
  return Object.freeze({
    files,
    fallbackPath,
  });
}

export function resolveReviewAsset(assetIndex, url) {
  const key = normalizeAssetLookupKey(url);
  if (key !== null) {
    const matched = assetIndex.files.get(key);
    if (matched !== undefined) {
      return matched;
    }
  }
  return assetIndex.fallbackPath;
}

/**
 * Builds the UI bundle once into an OS-temp directory (never touching git) and serves
 * it over a lightweight loopback HTTP server so 59 Chromium captures + 3 E2E tasks
 * execute in ~20-30s instead of transferring 250 unbundled ESM files per context.
 */
async function buildAndServeUi(port, tmpBuildDir) {
  const viteBin = path.join(UI_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  await new Promise((resolve, reject) => {
    const build = spawn(
      process.execPath,
      [viteBin, 'build', '--outDir', tmpBuildDir, '--emptyOutDir', '--logLevel', 'error'],
      {
        cwd: UI_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, FORCE_COLOR: '0' },
      },
    );
    const errChunks = [];
    build.stderr?.on('data', (d) => errChunks.push(d.toString()));
    build.on('error', reject);
    build.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Vite build failed (${code}): ${errChunks.join('')}`));
    });
  });

  const assetIndex = buildReviewAssetIndex(tmpBuildDir);
  if (!assetIndex.files.has('/index.html')) {
    throw new Error(`Vite build output missing index.html in ${tmpBuildDir}`);
  }

  const server = http.createServer((req, res) => {
    const targetPath = resolveReviewAsset(assetIndex, req.url);
    const ext = path.extname(targetPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(targetPath).pipe(res);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });

  return {
    url: `http://127.0.0.1:${port}/`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}

export async function runScenario(
  browser,
  baseUrl,
  scenario,
  { screenshotsDir, diffsDir, baseDir },
) {
  const { scenarioId, fixture, baseline } = scenario;
  const t0 = Date.now();
  const context = await browser.newContext({
    viewport: baseline.viewport,
    colorScheme: baseline.theme,
    reducedMotion: 'reduce',
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(String(err));
  });

  const screenshotPath = path.join(screenshotsDir, `${scenarioId}.png`);
  try {
    const sessionConfig = fixture.buildSession({
      theme: baseline.theme,
      language: baseline.language,
    });
    await attachMockIpc(page, sessionConfig, {
      theme: baseline.theme,
      language: baseline.language,
      localStorageEntries: fixture.localStorage || {},
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForSelector('[data-testid="app-shell"]', { timeout: 15000 });

    if (fixture.readySelector) {
      await page.waitForSelector(fixture.readySelector, { timeout: 10000 });
    }
    if (typeof fixture.navigate === 'function') {
      await fixture.navigate(page, baseline, sessionConfig);
    }

    // Settle fonts, lazy views, and 2 animation frames for 100% deterministic captures
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });

    // Keep a real pointer left by navigation from masking isolated CDP hover states.
    await page.mouse.move(0, 0);
    const domAudit = await runDomHardAssertions(page, {
      checkTestbenchMonitor: fixture.view === 'testbench',
      fixtureId: fixture.id,
    });

    await page.screenshot({
      path: screenshotPath,
      animations: 'disabled',
      caret: 'hide',
    });

    const postCaptureViolations = await fixture.afterCapture?.(page, sessionConfig);
    if (Array.isArray(postCaptureViolations) && postCaptureViolations.length > 0) {
      domAudit.violations.push(...postCaptureViolations);
    }
    const assertions = buildAssertionVerdict(domAudit, { consoleErrors, pageErrors });
    const beforePath = baseDir ? path.join(baseDir, 'screenshots', `${scenarioId}.png`) : null;
    const diffOutPath = path.join(diffsDir, `${scenarioId}.png`);
    const diff = compareScreenshots({
      beforePath,
      afterPath: screenshotPath,
      diffOutPath,
    });

    return {
      scenarioId,
      fixtureId: fixture.id,
      view: fixture.view,
      state: fixture.state,
      kind: fixture.kind,
      title: fixture.title,
      flagship: fixture.flagship,
      baselineId: baseline.id,
      baselineLabel: baseline.label,
      viewport: baseline.viewport,
      theme: baseline.theme,
      language: baseline.language,
      durationMs: Date.now() - t0,
      screenshotPath,
      assertions,
      diff,
    };
  } catch (err) {
    return {
      scenarioId,
      fixtureId: fixture.id,
      view: fixture.view,
      state: fixture.state,
      kind: fixture.kind,
      title: fixture.title,
      flagship: fixture.flagship,
      baselineId: baseline.id,
      baselineLabel: baseline.label,
      viewport: baseline.viewport,
      theme: baseline.theme,
      language: baseline.language,
      durationMs: Date.now() - t0,
      screenshotPath: fs.existsSync(screenshotPath) ? screenshotPath : null,
      assertions: {
        passed: false,
        violationCount: 1,
        testbenchMonitorTop: null,
        violations: [
          {
            category: 'runner-exception',
            selector: fixture.id,
            message: err instanceof Error ? err.message : String(err),
          },
        ],
      },
      diff: {
        status: 'no-base',
        diffPixels: null,
        totalPixels: null,
        diffPercent: null,
        diffPath: null,
        beforePath: null,
      },
    };
  } finally {
    await context.close();
  }
}

async function runPool(items, concurrency, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await workerFn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

function resolvePathThroughExistingAncestor(targetPath) {
  const resolved = path.resolve(targetPath);
  const suffix = [];
  let current = resolved;
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    suffix.unshift(path.basename(current));
    current = parent;
  }
  let realBase = current;
  try {
    realBase = fs.realpathSync(current);
  } catch {
    realBase = current;
  }
  return suffix.length > 0 ? path.join(realBase, ...suffix) : realBase;
}

function isSameOrInside(candidate, container) {
  const rel = path.relative(container, candidate);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

/**
 * Validates `--out` and `--base` BEFORE creating any directories on disk:
 *   1. Refuses `--out` inside the git working tree (`repoRoot`).
 *   2. Requires `--out` strictly inside `os.tmpdir()` (`tmpRoot`).
 *   3. Refuses `--base` and `--out` resolving to the same directory or nested inside each other.
 */
export function validateReviewDirectories({
  outDir,
  baseDir = null,
  repoRoot = path.resolve(UI_ROOT, '..'),
  tmpRoot = os.tmpdir(),
}) {
  if (!outDir || typeof outDir !== 'string') {
    throw new Error('Review output directory (--out) must be a non-empty path');
  }
  const realRepo = resolvePathThroughExistingAncestor(repoRoot);
  const realTmp = resolvePathThroughExistingAncestor(tmpRoot);
  const realOut = resolvePathThroughExistingAncestor(outDir);

  if (isSameOrInside(realOut, realRepo)) {
    throw new Error(
      `Refusing to write UI review artifacts inside git working tree: ${realOut} (repo: ${realRepo})`,
    );
  }
  if (!isSameOrInside(realOut, realTmp) || realOut === realTmp) {
    throw new Error(
      `Refusing to write UI review artifacts outside OS temp dir (${realTmp}): ${realOut}`,
    );
  }

  let realBase = null;
  if (baseDir) {
    realBase = resolvePathThroughExistingAncestor(baseDir);
    if (isSameOrInside(realOut, realBase) || isSameOrInside(realBase, realOut)) {
      throw new Error(
        `Refusing to clobber baseline: --out (${realOut}) and --base (${realBase}) must not be equal or nested`,
      );
    }
  }

  return { outDir: realOut, baseDir: realBase };
}

async function main() {
  const startTotal = Date.now();
  const opts = parseArgs(process.argv.slice(2));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const rawOutDir = opts.outDir || path.join(os.tmpdir(), `autra-ui-review-${stamp}`);

  // Validate --out and --base BEFORE creating any directory on disk
  const repoRoot = path.resolve(UI_ROOT, '..');
  const { outDir, baseDir } = validateReviewDirectories({
    outDir: rawOutDir,
    baseDir: opts.baseDir,
    repoRoot,
    tmpRoot: os.tmpdir(),
  });

  const screenshotsDir = path.join(outDir, 'screenshots');
  const diffsDir = path.join(outDir, 'diffs');
  fs.mkdirSync(screenshotsDir, { recursive: true });
  fs.mkdirSync(diffsDir, { recursive: true });

  const scenarios = opts.onlyE2e ? [] : expandFixtureMatrix({ filter: opts.filter });
  const port = await getFreePort();
  const tmpBuildDir = path.join(os.tmpdir(), `autra-ui-review-dist-${process.pid}`);
  let server = null;
  let browser = null;

  try {
    server = await buildAndServeUi(port, tmpBuildDir);
    const executablePath = findChromiumExecutable();
    browser = await chromium.launch({
      headless: true,
      executablePath,
      args: [
        '--font-render-hinting=none',
        '--disable-gpu-vsync',
        '--disable-dev-shm-usage',
        '--no-sandbox',
      ],
    });

    const scenarioResults = await runPool(scenarios, opts.concurrency, (sc) =>
      runScenario(browser, server.url, sc, {
        screenshotsDir,
        diffsDir,
        baseDir,
      }),
    );

    const e2eResult = opts.skipE2e ? null : await runCoreTaskE2E(browser, server.url);

    const collagePath = path.join(outDir, 'collage-changed.png');
    const collage = buildChangedCollagePng(scenarioResults, collagePath, {
      fallbackToFlagships: !baseDir,
    });

    const totals = {
      scenarios: scenarioResults.length,
      hardPassed: scenarioResults.filter((r) => r.assertions.passed).length,
      hardFailed: scenarioResults.filter((r) => !r.assertions.passed).length,
      diffMajor: scenarioResults.filter((r) => r.diff?.status === 'major').length,
      diffMinor: scenarioResults.filter((r) => r.diff?.status === 'minor').length,
      diffUnchanged: scenarioResults.filter((r) => r.diff?.status === 'unchanged').length,
      diffNoBase: scenarioResults.filter((r) => !r.diff || r.diff.status === 'no-base').length,
    };

    const summary = {
      timestamp: new Date().toISOString(),
      outDir,
      baseDir,
      filter: opts.filter || null,
      durationMs: Date.now() - startTotal,
      totals,
      collage,
      e2e: e2eResult,
      scenarios: scenarioResults,
    };

    const summaryPath = path.join(outDir, 'summary.json');
    const reportPath = path.join(outDir, 'report.html');
    fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
    fs.writeFileSync(reportPath, generateReportHtml(summary));

    // Concise terminal summary
    console.log(`\n=== Autra UI Review Complete (${summary.durationMs}ms) ===`);
    console.log(`Output:  ${outDir}`);
    console.log(`Report:  ${reportPath}`);
    console.log(`Summary: ${summaryPath}`);
    if (collage) console.log(`Collage: ${collage.path} (${collage.mode}, ${collage.count} items)`);
    console.log(
      `Matrix:  ${totals.hardPassed}/${totals.scenarios} hard passed | ${totals.hardFailed} failed | Diff: ${totals.diffMajor} major, ${totals.diffMinor} minor, ${totals.diffUnchanged} unchanged`,
    );
    if (e2eResult) {
      console.log(
        `E2E:     ${e2eResult.passedCount}/${e2eResult.total} scripts passed (${e2eResult.durationMs}ms)`,
      );
      for (const s of e2eResult.scripts) {
        console.log(
          `  - [${s.passed ? 'PASS' : 'FAIL'}] ${s.id} (${s.durationMs}ms)${s.error ? `: ${s.error}` : ''}`,
        );
      }
    }

    if (totals.hardFailed > 0) {
      console.error('\nHard Assertion Failures:');
      for (const r of scenarioResults.filter((x) => !x.assertions.passed)) {
        console.error(`  * ${r.scenarioId}:`);
        for (const v of r.assertions.violations) {
          console.error(`      [${v.category}] ${v.selector} — ${v.message}`);
        }
      }
    }

    const hardOk = totals.hardFailed === 0 && (!e2eResult || e2eResult.passed);
    process.exitCode = hardOk ? 0 : 1;
  } finally {
    const cleanupErrors = [];
    try {
      if (browser) await browser.close();
    } catch (err) {
      cleanupErrors.push(err);
    } finally {
      try {
        if (server) await server.close();
      } catch (err) {
        cleanupErrors.push(err);
      } finally {
        try {
          fs.rmSync(tmpBuildDir, { recursive: true, force: true });
        } catch (err) {
          cleanupErrors.push(err);
        }
      }
    }
    if (cleanupErrors.length > 0) {
      console.error('Cleanup errors during UI review teardown:', cleanupErrors);
    }
  }
}

const isDirectRun =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
