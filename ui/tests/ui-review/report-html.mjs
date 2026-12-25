/**
 * Single-page self-contained visual diff & assertion review board (`report.html`).
 *
 * Features (#1128):
 *   - Top statistics bar (Total, Hard Pass/Fail, Major/Minor/Unchanged Diff, E2E scripts & runtime)
 *   - Filter bar (Only Failed / Only Changed / By View / By Viewport+Theme / Search)
 *   - Hard failures and >2.0% major visual diffs pinned at the top for immediate triage
 *   - Before | After | Red-Green Diff 3-up view + interactive split slider comparison
 *   - Expandable failed assertions & offending CSS selector checklist
 *   - Self-contained: images embedded as base64 data URIs so report.html opens offline anywhere
 */
import fs from 'node:fs';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pngToDataUri(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const buf = fs.readFileSync(filePath);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

export function generateReportHtml(summary) {
  const scenarios = [...(summary.scenarios || [])].sort((a, b) => {
    // Pin hard failures first, then major diffs (>2%), then minor diffs, then unchanged
    const rank = (item) => {
      if (!item.assertions.passed) return 0;
      if (item.diff?.status === 'major') return 1;
      if (item.diff?.status === 'minor') return 2;
      return 3;
    };
    const diffRank = rank(a) - rank(b);
    if (diffRank !== 0) return diffRank;
    return (b.diff?.diffPercent ?? 0) - (a.diff?.diffPercent ?? 0);
  });

  const views = [...new Set(scenarios.map((s) => s.view))];
  const baselines = [...new Set(scenarios.map((s) => s.baselineId))];

  const cardsHtml = scenarios
    .map((sc) => {
      const afterUri = pngToDataUri(sc.screenshotPath);
      const beforeUri = pngToDataUri(sc.diff?.beforePath);
      const diffUri = pngToDataUri(sc.diff?.diffPath);
      const hardPassed = sc.assertions.passed;
      const diffStatus = sc.diff?.status || 'no-base';
      const diffPct = sc.diff?.diffPercent;
      const isChanged = diffStatus === 'major' || diffStatus === 'minor';

      const diffBadgeClass =
        diffStatus === 'major'
          ? 'badge-major'
          : diffStatus === 'minor'
            ? 'badge-minor'
            : diffStatus === 'unchanged'
              ? 'badge-ok'
              : 'badge-muted';
      const diffBadgeText =
        diffStatus === 'no-base'
          ? 'No Base'
          : `${diffPct.toFixed(2)}% (${diffStatus === 'major' ? '>2.0% Review' : diffStatus === 'minor' ? '0.15-2.0% Notice' : '<0.15% Ignored'})`;

      const violationsHtml =
        sc.assertions.violations.length > 0
          ? `<details class="violations-box" open>
              <summary>Failed Assertions (${sc.assertions.violations.length}) — click to toggle selectors</summary>
              <ul class="violations-list">
                ${sc.assertions.violations
                  .map(
                    (v) =>
                      `<li><span class="v-cat">${escapeHtml(v.category)}</span> <code class="v-sel">${escapeHtml(v.selector)}</code> — ${escapeHtml(v.message)}</li>`,
                  )
                  .join('')}
              </ul>
            </details>`
          : `<details class="violations-box is-pass">
              <summary>All 4 Hard Assertions Passed (0 console errors, 0 hscroll, 0 clipped/overlapping buttons${sc.assertions.testbenchMonitorTop !== null ? `, monitor top ${sc.assertions.testbenchMonitorTop}px` : ''})</summary>
              <p class="muted">No selector violations detected in ${sc.viewport.width}×${sc.viewport.height}.</p>
            </details>`;

      const mediaHtml = beforeUri
        ? `<div class="view-mode-bar">
            <button type="button" class="mode-btn is-active" data-mode="triad">Before | After | Diff</button>
            <button type="button" class="mode-btn" data-mode="slider">Interactive Slider</button>
          </div>
          <div class="triad-grid">
            <figure><figcaption>Before (Base)</figcaption><img loading="lazy" src="${beforeUri}" alt="Before" /></figure>
            <figure><figcaption>After (Current)</figcaption><img loading="lazy" src="${afterUri}" alt="After" /></figure>
            <figure><figcaption>Red-Green Diff</figcaption><img loading="lazy" src="${diffUri}" alt="Diff" /></figure>
          </div>
          <div class="slider-wrap" hidden>
            <div class="slider-stage">
              <img class="slider-after" loading="lazy" src="${afterUri}" alt="After" />
              <div class="slider-before-clip" style="width:50%">
                <img class="slider-before" loading="lazy" src="${beforeUri}" alt="Before" />
              </div>
            </div>
            <label class="slider-control">
              <span>Before</span>
              <input type="range" min="0" max="100" value="50" />
              <span>After</span>
            </label>
          </div>`
        : `<div class="single-shot">
            <figure><figcaption>Current Capture (${sc.viewport.width}×${sc.viewport.height})</figcaption><img loading="lazy" src="${afterUri}" alt="${escapeHtml(sc.title)}" /></figure>
          </div>`;

      return `<article class="card ${!hardPassed ? 'is-failed' : ''} ${diffStatus === 'major' ? 'is-major' : ''}"
        data-view="${escapeHtml(sc.view)}"
        data-baseline="${escapeHtml(sc.baselineId)}"
        data-failed="${!hardPassed ? 'true' : 'false'}"
        data-changed="${isChanged ? 'true' : 'false'}"
        data-search="${escapeHtml(`${sc.fixtureId} ${sc.title} ${sc.view} ${sc.baselineLabel}`).toLowerCase()}">
        <header class="card-head">
          <div class="card-title-group">
            <span class="mono id-pill">${escapeHtml(sc.fixtureId)}</span>
            <strong>${escapeHtml(sc.title)}</strong>
          </div>
          <div class="card-badges">
            <span class="badge badge-muted">${escapeHtml(sc.baselineLabel)}</span>
            <span class="badge ${hardPassed ? 'badge-ok' : 'badge-fail'}">${hardPassed ? 'HARD PASS' : `HARD FAIL (${sc.assertions.violationCount})`}</span>
            <span class="badge ${diffBadgeClass}">${escapeHtml(diffBadgeText)}</span>
            <span class="mono muted">${sc.durationMs}ms</span>
          </div>
        </header>
        ${violationsHtml}
        ${mediaHtml}
      </article>`;
    })
    .join('\n');

  const e2eRowsHtml = (summary.e2e?.scripts || [])
    .map(
      (s) => `<tr>
        <td class="mono">${escapeHtml(s.id)}</td>
        <td>${escapeHtml(s.title)}</td>
        <td><span class="badge ${s.passed ? 'badge-ok' : 'badge-fail'}">${s.passed ? 'PASS' : 'FAIL'}</span></td>
        <td class="mono">${s.durationMs}ms</td>
        <td class="mono muted">${escapeHtml(s.error || s.summary || 'OK')}</td>
      </tr>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Autra UI Visual Diff &amp; Gate Report — ${escapeHtml(summary.timestamp)}</title>
<style>
  :root {
    --bg: #121316; --surface: #1b1d22; --card: #22252c; --line: #2f333d;
    --text: #eceef2; --muted: #989da8; --blue: #3b74e8;
    --ok: #3ea872; --warn: #d49a3a; --major: #ea782e; --fail: #e05d5d;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: var(--bg); color: var(--text); font-size: 13px; line-height: 1.5; }
  .mono { font-family: ui-monospace, 'Cascadia Code', Consolas, monospace; }
  .muted { color: var(--muted); }
  .top-header { position: sticky; top: 0; z-index: 20; background: #16181d; border-bottom: 1px solid var(--line); padding: 12px 20px; }
  .top-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  h1 { margin: 0; font-size: 16px; font-weight: 600; }
  .kpis { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 10px; }
  .kpi { background: var(--card); border: 1px solid var(--line); border-radius: 6px; padding: 6px 12px; display: flex; gap: 8px; align-items: baseline; }
  .kpi b { font-size: 15px; }
  .filters { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--line); }
  .filters label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
  .filters select, .filters input[type="search"] { background: var(--bg); color: var(--text); border: 1px solid var(--line); border-radius: 5px; padding: 4px 8px; font-size: 12px; }
  main { padding: 16px 20px 40px; max-width: 1680px; margin: 0 auto; }
  .e2e-box { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; margin-bottom: 18px; }
  .e2e-box h2 { margin: 0 0 8px; font-size: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); }
  .card { background: var(--surface); border: 1px solid var(--line); border-radius: 8px; padding: 12px 14px; margin-bottom: 16px; }
  .card.is-failed { border-color: var(--fail); box-shadow: 0 0 0 1px rgba(224,93,93,0.35); }
  .card.is-major { border-color: var(--major); }
  .card-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
  .card-title-group { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .id-pill { background: var(--card); border: 1px solid var(--line); border-radius: 4px; padding: 2px 6px; font-size: 11px; }
  .card-badges { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .badge { border-radius: 4px; padding: 2px 7px; font-size: 11px; font-weight: 600; }
  .badge-ok { background: rgba(62,168,114,0.18); color: var(--ok); }
  .badge-fail { background: rgba(224,93,93,0.22); color: var(--fail); }
  .badge-minor { background: rgba(212,154,58,0.2); color: var(--warn); }
  .badge-major { background: rgba(234,120,46,0.25); color: var(--major); }
  .badge-muted { background: var(--card); color: var(--muted); }
  .violations-box { background: rgba(224,93,93,0.08); border: 1px solid rgba(224,93,93,0.35); border-radius: 6px; padding: 6px 10px; margin-bottom: 10px; font-size: 12px; }
  .violations-box.is-pass { background: rgba(62,168,114,0.07); border-color: rgba(62,168,114,0.25); }
  .violations-list { margin: 6px 0 0; padding-left: 18px; }
  .v-cat { font-weight: 600; color: var(--fail); }
  .v-sel { background: var(--bg); padding: 1px 4px; border-radius: 3px; }
  .view-mode-bar { display: flex; gap: 6px; margin-bottom: 8px; }
  .mode-btn { background: var(--card); color: var(--text); border: 1px solid var(--line); border-radius: 5px; padding: 4px 10px; cursor: pointer; font-size: 12px; }
  .mode-btn.is-active { background: var(--blue); border-color: var(--blue); color: #fff; }
  .triad-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  .single-shot figure, .triad-grid figure { margin: 0; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
  figcaption { font-size: 11px; color: var(--muted); padding: 4px 8px; border-bottom: 1px solid var(--line); }
  img { display: block; width: 100%; height: auto; }
  .slider-stage { position: relative; max-width: 960px; border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
  .slider-before-clip { position: absolute; inset: 0 auto 0 0; overflow: hidden; border-right: 2px solid var(--blue); }
  .slider-before-clip img { width: auto; max-width: none; height: 100%; }
  .slider-control { display: flex; align-items: center; gap: 10px; max-width: 960px; margin-top: 8px; }
  .slider-control input { flex: 1; }
  .card[hidden], .triad-grid[hidden], .slider-wrap[hidden] { display: none !important; }
</style>
</head>
<body>
<header class="top-header">
  <div class="top-row">
    <h1>Autra UI State Fixture Gallery &amp; Visual Diff Board</h1>
    <span class="mono muted">${escapeHtml(summary.timestamp)} · Total ${summary.durationMs}ms${summary.baseDir ? ` · Base: ${escapeHtml(summary.baseDir)}` : ''}</span>
  </div>
  <div class="kpis">
    <div class="kpi"><span class="muted">Captures</span><b>${summary.totals.scenarios}</b></div>
    <div class="kpi"><span class="muted">Hard Pass</span><b style="color:var(--ok)">${summary.totals.hardPassed}</b></div>
    <div class="kpi"><span class="muted">Hard Fail</span><b style="color:${summary.totals.hardFailed > 0 ? 'var(--fail)' : 'var(--ok)'}">${summary.totals.hardFailed}</b></div>
    <div class="kpi"><span class="muted">&gt;2.0% Major</span><b style="color:var(--major)">${summary.totals.diffMajor}</b></div>
    <div class="kpi"><span class="muted">0.15–2.0% Minor</span><b style="color:var(--warn)">${summary.totals.diffMinor}</b></div>
    <div class="kpi"><span class="muted">&lt;0.15% Ignored</span><b style="color:var(--ok)">${summary.totals.diffUnchanged}</b></div>
    <div class="kpi"><span class="muted">E2E Tasks</span><b style="color:${summary.e2e?.passed ? 'var(--ok)' : 'var(--fail)'}">${summary.e2e?.passedCount ?? 0}/${summary.e2e?.total ?? 0} (${summary.e2e?.durationMs ?? 0}ms)</b></div>
  </div>
  <div class="filters">
    <label><input type="checkbox" id="flt-failed" /> Only Failed</label>
    <label><input type="checkbox" id="flt-changed" /> Only Changed</label>
    <select id="flt-view">
      <option value="">All Views (${views.length})</option>
      ${views.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('')}
    </select>
    <select id="flt-baseline">
      <option value="">All Viewports / Themes (${baselines.length})</option>
      ${baselines.map((b) => `<option value="${escapeHtml(b)}">${escapeHtml(b)}</option>`).join('')}
    </select>
    <input type="search" id="flt-search" placeholder="Filter fixture or state..." />
    <span id="flt-count" class="mono muted"></span>
  </div>
</header>
<main>
  ${
    e2eRowsHtml
      ? `<section class="e2e-box">
          <h2>Core User Task E2E Scripts (Real Chromium · ${summary.e2e?.durationMs ?? 0}ms)</h2>
          <table>
            <thead><tr><th>Script</th><th>Workflow</th><th>Status</th><th>Time</th><th>Details</th></tr></thead>
            <tbody>${e2eRowsHtml}</tbody>
          </table>
        </section>`
      : ''
  }
  <section id="cards">
    ${cardsHtml}
  </section>
</main>
<script>
  const cards = [...document.querySelectorAll('.card')];
  const fltFailed = document.getElementById('flt-failed');
  const fltChanged = document.getElementById('flt-changed');
  const fltView = document.getElementById('flt-view');
  const fltBase = document.getElementById('flt-baseline');
  const fltSearch = document.getElementById('flt-search');
  const fltCount = document.getElementById('flt-count');

  function applyFilters() {
    const q = (fltSearch.value || '').trim().toLowerCase();
    let shown = 0;
    for (const card of cards) {
      const ok =
        (!fltFailed.checked || card.dataset.failed === 'true') &&
        (!fltChanged.checked || card.dataset.changed === 'true') &&
        (!fltView.value || card.dataset.view === fltView.value) &&
        (!fltBase.value || card.dataset.baseline === fltBase.value) &&
        (!q || (card.dataset.search || '').includes(q));
      card.hidden = !ok;
      if (ok) shown += 1;
    }
    fltCount.textContent = shown + ' / ' + cards.length + ' shown';
  }

  for (const el of [fltFailed, fltChanged, fltView, fltBase, fltSearch]) {
    el.addEventListener('input', applyFilters);
    el.addEventListener('change', applyFilters);
  }
  applyFilters();

  for (const card of cards) {
    const buttons = [...card.querySelectorAll('.mode-btn')];
    const triad = card.querySelector('.triad-grid');
    const slider = card.querySelector('.slider-wrap');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        buttons.forEach((b) => b.classList.toggle('is-active', b === btn));
        const mode = btn.dataset.mode;
        if (triad) triad.hidden = mode !== 'triad';
        if (slider) slider.hidden = mode !== 'slider';
      });
    });
    const range = card.querySelector('.slider-control input');
    const clip = card.querySelector('.slider-before-clip');
    if (range && clip) {
      range.addEventListener('input', () => {
        clip.style.width = range.value + '%';
      });
    }
  }
</script>
</body>
</html>`;
}
