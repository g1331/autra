// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import { formatBitRanges } from '../src/features/views/bitLayout';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { TestbenchView } from '../src/features/views/TestbenchView';
import { auditDomHardAssertions } from './ui-review/assertions.mjs';
import {
  buildCanFdStressScenario,
  buildGatewayProjection,
  buildLinProjection,
} from './fixtures/ui-states/views-basic.mjs';
import { buildTestbenchSnapshot } from './fixtures/ui-states/views-advanced.mjs';
import { mockCapabilities, mockController } from './support/workbench-state.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

beforeEach(() => {
  previewLanguage('en');
});

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('style');
  document.body.innerHTML = '';
  previewLanguage('system');
});

function setRect(el, rect) {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      width: rect.right - rect.left,
      height: rect.bottom - rect.top,
      x: rect.left,
      y: rect.top,
      ...rect,
    }),
  });
}

describe('Wave 2C (#1235): CommunicationView Golden Template 2', () => {
  test('renders PageHeader(h1), frozen shared primitives, zero data-allow-hscroll on signal table & legend, and <= 1 primary CTA', () => {
    const scenario = buildCanFdStressScenario({ withOverlap: true });
    const controller = mockController({
      capabilities: mockCapabilities({ hasWorkspace: true }),
      workspace: scenario.workspace,
      projection: scenario.projection,
      integrationInspection: scenario.integrationInspection,
    });

    const view = render(React.createElement(CommunicationView, { controller }));

    // PageHeader renders semantic h1 inside .autra-page-header
    const heading = view.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe(translate('editor.comm.title'));
    expect(heading.closest('header.autra-page-header')).not.toBeNull();

    // Signal table & bitgrid legend must NEVER carry data-allow-hscroll blind spots
    const tableWrap = view.container.querySelector('.comm-signals-table-wrap');
    expect(tableWrap).not.toBeNull();
    expect(tableWrap.hasAttribute('data-allow-hscroll')).toBe(false);
    const legend = view.getByTestId('bitgrid-legend');
    expect(legend.hasAttribute('data-allow-hscroll')).toBe(false);

    // Master filter toolbar uses frozen FilterBar primitive
    expect(view.container.querySelector('.autra-filter-bar.comm-master-toolbar')).not.toBeNull();

    // Single-screen solid primary CTA budget (<= 1 primary button on matrix)
    const primaryButtons = view.container.querySelectorAll('.autra-btn-primary');
    expect(primaryButtons.length).toBeLessThanOrEqual(1);

    // Zero raw native <select>
    expect(view.container.querySelectorAll('select')).toHaveLength(0);
  });

  test('64B precision bit ruler displays 8-column overview ticks, coupled b7..b0 local ruler, conflict hatch & bit-range readout', () => {
    const scenario = buildCanFdStressScenario({ withOverlap: true });
    const controller = mockController({
      capabilities: mockCapabilities({ hasWorkspace: true }),
      workspace: scenario.workspace,
      projection: scenario.projection,
      integrationInspection: scenario.integrationInspection,
    });

    const view = render(React.createElement(CommunicationView, { controller }));

    // 64B frame overview has 64 byte cells × 8 occupancy ticks = 512 ticks + 8 row bases (00..56)
    const overview = view.getByTestId('bit-byte-overview');
    expect(overview.querySelectorAll('[data-byte-index]')).toHaveLength(64);
    expect(overview.querySelectorAll('[data-tick-bit]')).toHaveLength(512);
    const rowBases = Array.from(overview.querySelectorAll('.bit-overview-row-base')).map((el) =>
      el.textContent?.trim(),
    );
    expect(rowBases).toEqual(['00', '08', '16', '24', '32', '40', '48', '56']);
    const colHeads = Array.from(overview.querySelectorAll('.bit-overview-col-head')).map((el) =>
      el.textContent?.trim(),
    );
    expect(colHeads).toEqual(['+0', '+1', '+2', '+3', '+4', '+5', '+6', '+7']);

    // Overlap banner carries explicit formatted bit range & single danger CTA
    const alert = view.getByTestId('bitgrid-overlap-alert');
    expect(alert.className).toContain('autra-banner');
    expect(view.getByTestId('bitgrid-overlap-range').textContent).toContain('8–15 (B1)');
    expect(view.getByTestId('bit-overview-byte-1').getAttribute('data-byte-conflict')).toBe('true');

    // Default active byte jumps straight to overlapping byte B1
    const localRuler = view.getByTestId('bit-local-ruler');
    expect(localRuler.getAttribute('data-selected-byte')).toBe('1');
    expect(view.getByTestId('bit-ruler-byte-label').textContent).toContain('B1 · bits 15–8');
    expect(view.getByTestId('bit-ruler-conflict-readout').textContent).toContain('8–15 (B1)');
    expect(localRuler.querySelectorAll('[data-bit-overlap="true"]')).toHaveLength(8);

    // Next / Prev steppers navigate bytes cleanly across 0..63
    fireEvent.click(view.getByTestId('bit-ruler-next-byte'));
    expect(localRuler.getAttribute('data-selected-byte')).toBe('2');
    expect(view.getByTestId('bit-ruler-byte-label').textContent).toContain('B2 · bits 23–16');
    fireEvent.click(view.getByTestId('bit-ruler-prev-byte'));
    expect(localRuler.getAttribute('data-selected-byte')).toBe('1');

    // Direct byte selection jumps to B63 (bits 511..504) and disables next stepper
    fireEvent.click(view.getByTestId('bit-overview-byte-63'));
    expect(localRuler.getAttribute('data-selected-byte')).toBe('63');
    expect(view.getByTestId('bit-ruler-byte-label').textContent).toContain('B63 · bits 511–504');
    expect(view.getByTestId('bit-ruler-next-byte').disabled).toBe(true);
    expect(
      Array.from(localRuler.querySelectorAll('[data-bit-index]')).map((el) =>
        Number(el.getAttribute('data-bit-index')),
      ),
    ).toEqual([511, 510, 509, 508, 507, 506, 505, 504]);

    // Verify CSS locks conflict hatch, tabular-nums, no ligatures, flex-wrap legend & container reflow
    const commCss = readFileSync(
      resolve(import.meta.dirname, '../src/features/views/CommunicationView.css'),
      'utf8',
    );
    expect(commCss).toContain('var(--conflict-hatch)');
    expect(commCss).toContain('font-variant-numeric: tabular-nums;');
    expect(commCss).toContain('font-variant-ligatures: none;');
    expect(commCss).toMatch(/\.bitgrid-legend\s*\{[^}]*flex-wrap:\s*wrap;/);
    expect(commCss).toMatch(/@container\s+comm-detail\s*\(max-width:\s*740px\)/);
  });

  test('formatBitRanges compresses contiguous and disjoint bit indices with byte labels', () => {
    expect(formatBitRanges([8, 9, 10, 11, 12, 13, 14, 15])).toBe('8–15 (B1)');
    expect(formatBitRanges([7, 8, 9])).toBe('7–9 (B0–B1)');
    expect(formatBitRanges([511, 504, 505])).toBe('504–505, 511 (B63)');
  });

  test('unifies RX/TX badges across Communication Matrix, LIN, Gateway, and Testbench with dual text/symbol encoding and passes Category 7 direction-color audit', () => {
    // 1. Communication Matrix + LIN + Gateway
    const scenario = buildCanFdStressScenario({ withOverlap: false });
    const gwCtrl = mockController({
      capabilities: mockCapabilities({ hasWorkspace: true }),
      workspace: scenario.workspace,
      projection: scenario.projection,
      integrationInspection: scenario.integrationInspection,
      gatewayProjection: buildGatewayProjection(),
      linProjection: buildLinProjection(),
    });
    const commView = render(React.createElement(CommunicationView, { controller: gwCtrl }));

    const matrixRxBadges = commView.container.querySelectorAll(
      '.dir-badge.rx[data-direction="rx"]',
    );
    const matrixTxBadges = commView.container.querySelectorAll(
      '.dir-badge.tx[data-direction="tx"]',
    );
    expect(matrixRxBadges.length).toBeGreaterThan(0);
    expect(matrixTxBadges.length).toBeGreaterThan(0);
    for (const badge of matrixRxBadges) {
      expect(badge.getAttribute('data-tone')).toBe('rx');
      expect(badge.textContent).toMatch(/\bRX\b/i);
      expect(badge.querySelector('svg')).not.toBeNull();
    }
    for (const badge of matrixTxBadges) {
      expect(badge.getAttribute('data-tone')).toBe('tx');
      expect(badge.textContent).toMatch(/\bTX\b/i);
      expect(badge.querySelector('svg')).not.toBeNull();
    }

    // Switch to LIN tab -> verify LIN frames use locked RX/TX badges too
    const linTab = commView.container.querySelector('[data-testid^="comm-lin-channel-tab-"]');
    expect(linTab).not.toBeNull();
    fireEvent.click(linTab);
    const linDirBadges = commView.container.querySelectorAll('.dir-badge[data-direction]');
    expect(linDirBadges.length).toBeGreaterThan(0);
    for (const badge of linDirBadges) {
      expect(badge.textContent).toMatch(/\b(RX|TX)\b/i);
      expect(badge.querySelector('svg')).not.toBeNull();
    }

    // Switch to Gateway tab -> verify FilterBar, <= 1 primary CTA, and RX/TX badges with dual encoding
    fireEvent.click(commView.getByTestId('comm-channel-tab-GW'));
    const gwPanel = commView.getByTestId('comm-gateway-panel');
    expect(gwPanel.querySelectorAll('.autra-btn-primary').length).toBeLessThanOrEqual(1);
    const gwRx = gwPanel.querySelectorAll('.gw-chip-dir.rx[data-direction="rx"]');
    const gwTx = gwPanel.querySelectorAll('.gw-chip-dir.tx[data-direction="tx"]');
    expect(gwRx.length).toBeGreaterThan(0);
    expect(gwTx.length).toBeGreaterThan(0);
    for (const badge of gwRx) {
      expect(badge.getAttribute('data-tone')).toBe('rx');
      expect(badge.textContent).toMatch(/\bRX\b/i);
      expect(badge.querySelector('svg')).not.toBeNull();
    }
    for (const badge of gwTx) {
      expect(badge.getAttribute('data-tone')).toBe('tx');
      expect(badge.textContent).toMatch(/\bTX\b/i);
      expect(badge.querySelector('svg')).not.toBeNull();
    }
    commView.unmount();

    // 2. Testbench -> verify .tb-dir-rx / .tb-dir-tx render explicit Rx/Tx text
    const tbScenario = buildCanFdStressScenario({ withOverlap: false });
    const tbCtrl = mockController({
      capabilities: mockCapabilities({ hasWorkspace: true }),
      workspace: tbScenario.workspace,
      projection: tbScenario.projection,
      integrationInspection: tbScenario.integrationInspection,
      testbenchSnapshot: buildTestbenchSnapshot({ running: true }),
    });
    const tbView = render(React.createElement(TestbenchView, { controller: tbCtrl }));
    expect(tbView.container.querySelectorAll('.tb-dir-rx').length).toBeGreaterThan(0);
    expect(tbView.container.querySelectorAll('.tb-dir-tx').length).toBeGreaterThan(0);
    for (const node of tbView.container.querySelectorAll('.tb-dir-rx')) {
      expect(node.textContent).toMatch(/\bRX\b/i);
    }
    for (const node of tbView.container.querySelectorAll('.tb-dir-tx')) {
      expect(node.textContent).toMatch(/\bTX\b/i);
    }
    tbView.unmount();

    // 3. Category 7 runtime audit catches direction color drift and missing text encoding, and passes exact matches
    document.documentElement.style.setProperty('--direction-rx-fg', '#164ca9');
    document.documentElement.style.setProperty('--direction-rx-bg', '#e1e9f5');
    document.documentElement.style.setProperty('--direction-tx-fg', '#005d59');
    document.documentElement.style.setProperty('--direction-tx-bg', '#dfebeb');

    document.body.innerHTML = `
      <div>
        <span class="autra-badge dir-badge rx" data-direction="rx" style="color: rgb(22, 76, 169); background-color: rgb(225, 233, 245);">RX</span>
        <span class="autra-badge gw-chip-dir tx" data-direction="tx" style="color: rgb(0, 93, 89); background-color: rgb(223, 235, 235);">Tx</span>
        <span class="tb-dir-rx" style="color: rgb(22, 76, 169);">Rx</span>
        <span class="tb-dir-tx" style="color: rgb(0, 93, 89);">Tx</span>
      </div>
    `;
    for (const el of document.querySelectorAll('span')) {
      setRect(el, { left: 10, top: 10, right: 60, bottom: 28 });
    }
    const cleanAudit = auditDomHardAssertions({ doc: document, win: window });
    expect(cleanAudit.violations.filter((v) => v.category === 'direction-color-mismatch')).toEqual(
      [],
    );

    // Inject color drift (swapped RX fg to TX fg) + missing text label -> must hard-fail
    document.body.innerHTML = `
      <div>
        <span class="autra-badge dir-badge rx" data-testid="drifted-rx" data-direction="rx" style="color: rgb(0, 93, 89); background-color: rgb(225, 233, 245);">RX</span>
        <span class="autra-badge gw-chip-dir tx" data-testid="unlabeled-tx" data-direction="tx" style="color: rgb(0, 93, 89); background-color: rgb(223, 235, 235);">→</span>
      </div>
    `;
    for (const el of document.querySelectorAll('span')) {
      setRect(el, { left: 10, top: 10, right: 60, bottom: 28 });
    }
    const driftedAudit = auditDomHardAssertions({ doc: document, win: window });
    const dirViolations = driftedAudit.violations.filter(
      (v) => v.category === 'direction-color-mismatch',
    );
    expect(dirViolations).toHaveLength(2);
    expect(dirViolations[0].selector).toContain('drifted-rx');
    expect(dirViolations[1].selector).toContain('unlabeled-tx');
  });

  test('renders zero/unset ComFirstTimeout cleanly stacked in RX frames with guidance banner', () => {
    const scenario = buildCanFdStressScenario({ withOverlap: false });
    // Inject a zero ComFirstTimeout field on all ComSignal objects so any selected RX frame surfaces it
    const comSignals = scenario.projection.objects.filter((o) =>
      o.definitionId?.endsWith('/ComSignal'),
    );
    expect(comSignals.length).toBeGreaterThan(0);
    const rxFields = comSignals.map((sig, idx) => ({
      fieldId: `f-wave2c-first-timeout-${idx}`,
      objectId: sig.objectId,
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComFirstTimeout',
      label: 'ComFirstTimeout',
      kind: 'float',
      writable: true,
      lowerMultiplicity: 0,
      upperMultiplicity: 1,
      enumeration: [],
      current: { state: 'explicit', value: { kind: 'float', lexeme: '0' } },
      default: null,
      reason: null,
    }));
    const controller = mockController({
      capabilities: mockCapabilities({ hasWorkspace: true }),
      workspace: scenario.workspace,
      projection: {
        ...scenario.projection,
        fields: [...scenario.projection.fields, ...rxFields],
      },
      integrationInspection: scenario.integrationInspection,
    });

    const view = render(React.createElement(CommunicationView, { controller }));
    const rxRow = Array.from(view.container.querySelectorAll('[data-frame-row]')).find((row) =>
      row.querySelector('.dir-badge.rx'),
    );
    expect(rxRow).toBeTruthy();
    fireEvent.click(rxRow);

    const zeroTag = view.container.querySelector('[data-testid^="comm-first-timeout-zero-"]');
    expect(zeroTag).not.toBeNull();
    expect(zeroTag.className).toContain('autra-badge');
    expect(zeroTag.getAttribute('data-tone')).toBe('info');
    expect(within(view.getByTestId('comm-first-timeout-guidance')).getByText(/0 =/)).toBeTruthy();
  });
});
