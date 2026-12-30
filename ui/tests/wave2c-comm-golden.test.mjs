// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generate, parse, walk } from 'css-tree';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, translate } from '../src/i18n';
import {
  analyzeFrameBitLayout,
  formatBitRanges,
  groupByteConflicts,
} from '../src/features/views/bitLayout';
import { auditDraftViewport } from './ui-review/comm-matrix.mjs';
import { createBatchEditing } from '../src/features/editing/batchEditing';
import { workbenchCommands } from '../src/app/commands';
import { ViewNavigationMemoryProvider } from '../src/app/viewNavigationMemory';
import { CommunicationView } from '../src/features/views/CommunicationView';
import {
  CommSignalBitGrid,
  disambiguateSignalLabels,
  formatLegendSignalName,
} from '../src/features/views/CommSignalBitGrid';
import { CommFrameDetailPane } from '../src/features/views/CommFrameDetailPane';
import { TooltipProvider } from '../src/shared/ui';
import { TestbenchView } from '../src/features/views/TestbenchView';
import { auditDomHardAssertions } from './ui-review/assertions.mjs';
import {
  buildBasicViewFixtures,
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

const INTERACTIVE_PSEUDOS = new Set([
  'hover',
  'active',
  'focus',
  'focus-visible',
  'focus-within',
  'checked',
]);
const STATE_QUALIFIER_CLASSES = new Set([
  'is-active-byte',
  'is-selected',
  'is-signal-byte',
  'is-group-peer-byte',
  'selected',
  'sig-selected',
  'sig-group-peer',
]);
const RESTING_OVERVIEW_CONFLICT_CLASSES = new Set([
  'autra-btn',
  'autra-btn-ghost',
  'bit-overview-cell',
  'is-conflict',
]);
const RESTING_TICK_CONFLICT_CLASSES = new Set(['bit-tick', 'is-overlap']);
const RESTING_LOCAL_CONFLICT_CLASSES = new Set([
  'autra-btn',
  'autra-btn-ghost',
  'bit-cell',
  'overlap',
]);
const RESTING_BIT_CELL_CLASSES = new Set(['autra-btn', 'autra-btn-ghost', 'bit-cell']);

function inspectSelector(selNode) {
  const text = generate(selNode).replace(/\s+/g, ' ').trim();
  const nodes = selNode.children.toArray();
  let lastCombIdx = -1;
  let hasInteractivePseudo = false;
  let hasStateQualifier = false;
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    if (n.type === 'Combinator') lastCombIdx = i;
    if (n.type === 'PseudoClassSelector' && INTERACTIVE_PSEUDOS.has(n.name.toLowerCase())) {
      hasInteractivePseudo = true;
    }
    if (n.type === 'ClassSelector' && STATE_QUALIFIER_CLASSES.has(n.name)) {
      hasStateQualifier = true;
    }
  }
  const targetNodes = nodes.slice(lastCombIdx + 1);
  const targetClasses = new Set(
    targetNodes.filter((n) => n.type === 'ClassSelector').map((n) => n.name),
  );
  const targetHasPseudoOrAttr = targetNodes.some(
    (n) =>
      n.type === 'PseudoClassSelector' ||
      n.type === 'PseudoElementSelector' ||
      n.type === 'AttributeSelector',
  );
  return {
    text,
    hasInteractivePseudo,
    hasStateQualifier,
    targetClasses,
    targetHasPseudoOrAttr,
  };
}

function isRestingTarget(selInfo, requiredClasses, allowedClasses) {
  if (selInfo.hasInteractivePseudo || selInfo.hasStateQualifier || selInfo.targetHasPseudoOrAttr) {
    return false;
  }
  for (const cls of requiredClasses) {
    if (!selInfo.targetClasses.has(cls)) return false;
  }
  if (allowedClasses) {
    for (const cls of selInfo.targetClasses) {
      if (!allowedClasses.has(cls)) return false;
    }
  }
  return true;
}

function isConcretePositiveMaxHeight(val) {
  if (!val) return false;
  const match = val.trim().match(/^(\d+(?:\.\d+)?)(px|rem|em|lh|rlh)$/i);
  return Boolean(match && Number(match[1]) > 0);
}

/**
 * Parses CommunicationView.css with css-tree AST and verifies exact resting-state rule selectors
 * and declarations for precision bit-ruler conflict hatching, concrete numeric legend height cap,
 * and wrapping conflict readouts. Throws on any missing local rule so mutations fail loudly.
 */
function assertBitRulerCssContract(cssText) {
  const ast = parse(cssText, {
    parseCustomProperty: true,
    onParseError(err) {
      throw err;
    },
  });
  const rules = [];
  walk(ast, {
    visit: 'Rule',
    enter(rule) {
      if (!rule.prelude || rule.prelude.type !== 'SelectorList') return;
      const selectors = [];
      rule.prelude.children.forEach((sel) => {
        selectors.push(inspectSelector(sel));
      });
      const decls = new Map();
      rule.block.children.forEach((child) => {
        if (child.type === 'Declaration') {
          decls.set(child.property.toLowerCase(), generate(child.value).trim());
        }
      });
      rules.push({ selectors, decls });
    },
  });

  const hasRule = (selectorPredicate, propPredicate) =>
    rules.some((r) => r.selectors.some(selectorPredicate) && propPredicate(r.decls));

  // 1. Resting overview conflict byte cell (not hover/selected-only) uses var(--conflict-hatch) + var(--conflict-fg)
  if (
    !hasRule(
      (sel) =>
        isRestingTarget(
          sel,
          ['bit-overview-cell', 'is-conflict'],
          RESTING_OVERVIEW_CONFLICT_CLASSES,
        ),
      (d) =>
        (d.get('background') === 'var(--conflict-hatch)' ||
          d.get('background-image') === 'var(--conflict-hatch)') &&
        d.get('border-color') === 'var(--conflict-fg)',
    )
  ) {
    throw new Error(
      'Missing resting overview conflict byte rule (.bit-overview-cell.is-conflict) with --conflict-hatch and --conflict-fg',
    );
  }

  // 2. Resting overview conflict tick uses var(--conflict-fg)
  if (
    !hasRule(
      (sel) => isRestingTarget(sel, ['bit-tick', 'is-overlap'], RESTING_TICK_CONFLICT_CLASSES),
      (d) =>
        d.get('background') === 'var(--conflict-fg)' ||
        d.get('background-color') === 'var(--conflict-fg)',
    )
  ) {
    throw new Error(
      'Missing resting overview conflict tick rule (.bit-tick.is-overlap) with --conflict-fg',
    );
  }

  // 3. Resting local ruler conflict cell (not hover/selected-only) uses var(--conflict-hatch) + var(--conflict-fg)
  if (
    !hasRule(
      (sel) => isRestingTarget(sel, ['bit-cell', 'overlap'], RESTING_LOCAL_CONFLICT_CLASSES),
      (d) =>
        (d.get('background') === 'var(--conflict-hatch)' ||
          d.get('background-image') === 'var(--conflict-hatch)') &&
        d.get('color') === 'var(--conflict-fg)',
    )
  ) {
    throw new Error(
      'Missing resting local ruler conflict cell rule (.bit-cell.overlap) with --conflict-hatch and --conflict-fg',
    );
  }

  // 4. Legend wraps AND enforces a concrete positive numeric max-height (rejecting none/auto/initial) with vertical scroll
  const hasBoundedLegend = hasRule(
    (sel) => sel.text === '.bitgrid-legend',
    (d) =>
      d.get('flex-wrap') === 'wrap' &&
      isConcretePositiveMaxHeight(d.get('max-height')) &&
      d.get('overflow-y') === 'auto',
  );
  const hasUnboundedLegendOverride = hasRule(
    (sel) => sel.text === '.bitgrid-legend',
    (d) => d.has('max-height') && !isConcretePositiveMaxHeight(d.get('max-height')),
  );
  if (!hasBoundedLegend || hasUnboundedLegendOverride) {
    throw new Error(
      'Missing concrete numeric height-bounded scrollable .bitgrid-legend rule (flex-wrap: wrap, positive numeric max-height, overflow-y: auto)',
    );
  }

  // 5. Resting conflict readout badges allow safe wrapping without horizontal clipping
  if (
    !hasRule(
      (sel) => isRestingTarget(sel, ['bit-ruler-conflict-badge']),
      (d) => d.get('white-space') === 'normal' && d.get('overflow-wrap') === 'anywhere',
    )
  ) {
    throw new Error(
      'Missing wrapping rule on .bit-ruler-conflict-badge (white-space: normal; overflow-wrap: anywhere)',
    );
  }

  // 6. Precision numeric typography (tabular-nums + ligatures disabled) on resting .bit-cell
  if (
    !hasRule(
      (sel) => isRestingTarget(sel, ['bit-cell'], RESTING_BIT_CELL_CLASSES),
      (d) =>
        d.get('font-variant-numeric') === 'tabular-nums' &&
        d.get('font-variant-ligatures') === 'none',
    )
  ) {
    throw new Error('Missing tabular-nums + font-variant-ligatures: none on resting .bit-cell');
  }
}

function makeSyntheticFrame(dlc, signalSpecs) {
  const signals = signalSpecs.map((spec, idx) => ({
    id: spec.id,
    name: spec.name,
    objectId: `obj-${spec.id}`,
    comSignalPath: `/Config/Com/${spec.name}`,
    startBit: spec.startBit,
    bitLength: spec.bitLength,
    byteLength: spec.endian === 'Opaque' ? Math.ceil(spec.bitLength / 8) : null,
    isByteArray: spec.endian === 'Opaque',
    endian: spec.endian ?? 'Intel',
    signalTypeLexeme: spec.endian === 'Opaque' ? 'UINT8_N' : 'UINT8',
    initValue: '0',
    scaleText: '1 · raw',
    scalingMeta: null,
    comment: null,
    valueDescriptions: [],
    signalGroupId: null,
    signalGroupName: null,
    firstTimeoutMs: null,
    firstTimeoutField: null,
    startBitField: {
      fieldId: `field-sb-${spec.id}`,
      objectId: `obj-${spec.id}`,
      definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComBitPosition',
      label: 'ComBitPosition',
      kind: 'integer',
      writable: spec.writable !== false,
      lowerMultiplicity: 1,
      upperMultiplicity: 1,
      enumeration: [],
      current: { state: 'explicit', value: { kind: 'integer', lexeme: String(spec.startBit) } },
      default: null,
      reason: null,
    },
    bitLengthField: null,
    signalLengthField: null,
    endianField: null,
    signalTypeField: null,
    initValueField: null,
    staged: false,
    modified: false,
    ecucErrors: 0,
    index: idx,
  }));

  const analysis = analyzeFrameBitLayout(
    dlc,
    signals.map((s) => ({
      id: s.id,
      name: s.name,
      startBit: s.startBit,
      bitLength: s.bitLength,
      endian: s.endian,
    })),
  );

  return {
    id: 'frame-synthetic',
    name: 'SyntheticCanFdFrame',
    objectId: 'obj-frame-synthetic',
    comPduObjectId: 'obj-pdu-synthetic',
    channelId: 'CAN0',
    direction: 'RX',
    canIdRaw: '0x123',
    canIdDisplay: '0x123',
    idType: '11-bit',
    isFd: dlc > 8,
    acceptsFd: dlc > 8,
    dlc,
    dlcField: null,
    canIdField: null,
    periodText: '10 ms',
    comment: null,
    signals,
    signalGroups: [],
    analysis,
    staged: false,
    modified: false,
    ecucErrors: 0,
  };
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

    const heading = view.getByRole('heading', { level: 1 });
    expect(heading.textContent).toBe(translate('editor.comm.title'));
    expect(heading.closest('header.autra-page-header')).not.toBeNull();

    const tableWrap = view.container.querySelector('.comm-signals-table-wrap');
    expect(tableWrap).not.toBeNull();
    expect(tableWrap.hasAttribute('data-allow-hscroll')).toBe(false);
    const legend = view.getByTestId('bitgrid-legend');
    expect(legend.hasAttribute('data-allow-hscroll')).toBe(false);

    expect(view.container.querySelector('.autra-filter-bar.comm-master-toolbar')).not.toBeNull();
    expect(view.container.querySelectorAll('.autra-btn-primary').length).toBeLessThanOrEqual(1);
    expect(view.container.querySelectorAll('select')).toHaveLength(0);
  });

  test('64B precision bit ruler displays 8-column overview ticks, coupled b7..b0 local ruler, and passes css-tree AST + negative mutation checks', () => {
    const scenario = buildCanFdStressScenario({ withOverlap: true });
    const controller = mockController({
      capabilities: mockCapabilities({ hasWorkspace: true }),
      workspace: scenario.workspace,
      projection: scenario.projection,
      integrationInspection: scenario.integrationInspection,
      stageChange: vi.fn(),
    });

    const view = render(React.createElement(CommunicationView, { controller }));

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

    const alert = view.getByTestId('bitgrid-overlap-alert');
    expect(alert.className).toContain('autra-banner');
    expect(view.getByTestId('bitgrid-overlap-range').textContent).toContain('8–15 (B1)');
    expect(view.getByTestId('bit-overview-byte-1').getAttribute('data-byte-conflict')).toBe('true');

    const localRuler = view.getByTestId('bit-local-ruler');
    expect(localRuler.getAttribute('data-selected-byte')).toBe('1');
    expect(view.getByTestId('bit-ruler-byte-label').textContent).toContain('B1 · bits 15–8');
    expect(view.getByTestId('bit-ruler-conflict-readout').textContent).toContain('8–15 (B1)');
    expect(localRuler.querySelectorAll('[data-bit-overlap="true"]')).toHaveLength(8);

    // Quick-move button explicitly names target signal and stages ONLY that signal
    const quickMoveBtn = view.getByTestId('bitgrid-quick-move-btn');
    expect(quickMoveBtn.textContent).toContain('Move YawRateOverlapSensor to Bit 16');
    fireEvent.click(quickMoveBtn);
    expect(controller.stageChange).toHaveBeenCalledTimes(1);
    expect(controller.stageChange).toHaveBeenCalledWith(
      expect.objectContaining({
        op: 'set-value',
        changeId: 'f-sig-overlap-pos',
        value: { state: 'explicit', value: { kind: 'integer', lexeme: '16' } },
      }),
    );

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

    // css-tree AST verification + negative mutation tests (deleting any local conflict rule MUST fail)
    const commCss = readFileSync(
      resolve(import.meta.dirname, '../src/features/views/CommunicationView.css'),
      'utf8',
    );
    expect(() => assertBitRulerCssContract(commCss)).not.toThrow();

    // Mutation 1 (selected-byte-only overview hatch): remove ONLY the resting conflict rule while
    // keeping .bit-overview-cell.is-conflict.is-active-byte hatch intact -> MUST fail
    const selectedOnlyOverviewHatch = commCss.replace(
      /(\.bit-overview-cell\.is-conflict,\s*[\s\S]*?\{[^}]*)background:\s*var\(--conflict-hatch\);/,
      '$1background: var(--surface);',
    );
    expect(selectedOnlyOverviewHatch).not.toBe(commCss);
    expect(selectedOnlyOverviewHatch).toMatch(
      /\.bit-overview-cell\.is-conflict\.is-active-byte[\s\S]*?background:\s*var\(--conflict-hatch\);/,
    );
    expect(() => assertBitRulerCssContract(selectedOnlyOverviewHatch)).toThrow(
      /overview conflict byte/,
    );

    // Mutation 2 (hover-only overview hatch): drop resting selector so ONLY :hover/:active keeps
    // --conflict-hatch on .bit-overview-cell.is-conflict -> MUST fail
    const hoverOnlyOverviewHatch = commCss
      .replace(
        /\.comm-stage\s+\.bit-overview-grid\s+button\.autra-btn\.autra-btn-ghost\.bit-overview-cell\.is-conflict,\s*/,
        '',
      )
      .replace(
        /(\.bit-overview-cell\.is-conflict\.is-active-byte[\s\S]*?\{[^}]*)background:\s*var\(--conflict-hatch\);/,
        '$1background: var(--surface);',
      );
    expect(hoverOnlyOverviewHatch).not.toBe(commCss);
    expect(hoverOnlyOverviewHatch).toMatch(
      /\.bit-overview-cell\.is-conflict:not\(:disabled\):not\(\s*\[aria-disabled='true'\]\s*\):hover[\s\S]*?background:\s*var\(--conflict-hatch\);/,
    );
    expect(() => assertBitRulerCssContract(hoverOnlyOverviewHatch)).toThrow(
      /overview conflict byte/,
    );

    // Mutation 3: removing .bit-tick.is-overlap fill must fail
    const noTickConflict = commCss.replace(
      /\.bit-tick\.is-overlap\s*\{[^}]*\}/,
      '.bit-tick.is-overlap { opacity: 1; }',
    );
    expect(() => assertBitRulerCssContract(noTickConflict)).toThrow(/overview conflict tick/);

    // Mutation 4 (hover-only local ruler hatch): drop resting .bit-cell.overlap selector while
    // keeping :hover hatch intact -> MUST fail
    const hoverOnlyLocalHatch = commCss.replace(
      /\.comm-stage\s+\.bit-ruler-grid\s+button\.autra-btn\.autra-btn-ghost\.bit-cell\.overlap,\s*/,
      '',
    );
    expect(hoverOnlyLocalHatch).not.toBe(commCss);
    expect(hoverOnlyLocalHatch).toMatch(
      /\.bit-cell\.overlap:not\(:disabled\):not\(\s*\[aria-disabled='true'\]\s*\):hover[\s\S]*?background:\s*var\(--conflict-hatch\);/,
    );
    expect(() => assertBitRulerCssContract(hoverOnlyLocalHatch)).toThrow(
      /local ruler conflict cell/,
    );

    // Mutation 5: replacing .bitgrid-legend max-height with none / auto / initial MUST fail
    for (const invalidHeight of ['none', 'auto', 'initial']) {
      const nonNumericLegend = commCss.replace(
        /(\.bitgrid-legend\s*\{[^}]*?)max-height:\s*[^;]+;/,
        `$1max-height: ${invalidHeight};`,
      );
      expect(nonNumericLegend).not.toBe(commCss);
      expect(() => assertBitRulerCssContract(nonNumericLegend)).toThrow(/bitgrid-legend/);
    }

    // Mutation 6: removing height cap / vertical scroll from .bitgrid-legend must fail
    const unboundedLegend = commCss.replace(
      /\.bitgrid-legend\s*\{[^}]*\}/,
      '.bitgrid-legend { display: flex; flex-wrap: wrap; }',
    );
    expect(() => assertBitRulerCssContract(unboundedLegend)).toThrow(/bitgrid-legend/);
  });

  test('P1-2: separates two independent same-byte conflicts (A×B on 0–1, C×D on 6–7) without merging and quick-move names exact target signal in zh-CN & en', () => {
    const frame = makeSyntheticFrame(8, [
      { id: 'sig-a', name: 'AlphaLongConflictSignal_A', startBit: 0, bitLength: 2 },
      { id: 'sig-b', name: 'BetaLongConflictSignal_B', startBit: 0, bitLength: 2 },
      { id: 'sig-c', name: 'GammaLongConflictSignal_C', startBit: 6, bitLength: 2 },
      { id: 'sig-d', name: 'DeltaLongConflictSignal_D', startBit: 6, bitLength: 2 },
    ]);

    // Pure helper verifies exact owner-set grouping
    const groups = groupByteConflicts(frame.analysis.bitMap, 0);
    expect(groups).toHaveLength(2);
    expect(groups[0].bits).toEqual([0, 1]);
    expect(groups[0].signals.map((s) => s.name)).toEqual([
      'AlphaLongConflictSignal_A',
      'BetaLongConflictSignal_B',
    ]);
    expect(groups[1].bits).toEqual([6, 7]);
    expect(groups[1].signals.map((s) => s.name)).toEqual([
      'GammaLongConflictSignal_C',
      'DeltaLongConflictSignal_D',
    ]);

    const onMove = vi.fn();
    const overlapIds = new Set(['sig-a', 'sig-b', 'sig-c', 'sig-d']);
    const view = render(
      React.createElement(CommSignalBitGrid, {
        frame,
        selectedSignal: frame.signals[0],
        hasExplicitSignalSelection: false,
        onSelectSignal: vi.fn(),
        overlapIds,
        overflowIds: new Set(),
        canMoveSelected: true,
        editBlocked: false,
        onMoveSignalToBit: onMove,
      }),
    );

    // Local ruler conflict readout renders TWO distinct badges — never C × D × A × B
    const badges = view.getAllByTestId('bit-ruler-conflict-group');
    expect(badges).toHaveLength(2);
    expect(badges[0].textContent).toContain('0–1 (B0)');
    expect(badges[0].textContent).toContain('AlphaLongConflictSignal_A × BetaLongConflictSignal_B');
    expect(badges[0].textContent).not.toContain('GammaLongConflictSignal_C');
    expect(badges[1].textContent).toContain('6–7 (B0)');
    expect(badges[1].textContent).toContain(
      'GammaLongConflictSignal_C × DeltaLongConflictSignal_D',
    );
    expect(badges[1].textContent).not.toContain('AlphaLongConflictSignal_A');

    // Quick-move CTA names BetaLongConflictSignal_B explicitly and passes only BetaLongConflictSignal_B to onMove
    const quickBtn = view.getByTestId('bitgrid-quick-move-btn');
    expect(quickBtn.textContent).toBe('Move BetaLongConflictSignal_B to Bit 2');
    fireEvent.click(quickBtn);
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'sig-b', name: 'BetaLongConflictSignal_B' }),
      2,
    );

    // Also check zh-CN wording explicitly names target signal and bit
    previewLanguage('zh-CN');
    view.rerender(
      React.createElement(CommSignalBitGrid, {
        frame,
        selectedSignal: frame.signals[0],
        hasExplicitSignalSelection: false,
        onSelectSignal: vi.fn(),
        overlapIds,
        overflowIds: new Set(),
        canMoveSelected: true,
        editBlocked: false,
        onMoveSignalToBit: onMove,
      }),
    );
    expect(view.getByTestId('bitgrid-quick-move-btn').textContent).toBe(
      '将 BetaLongConflictSignal_B 移至 Bit 2',
    );
  });

  test('P2-2: defaults local ruler to first conflict byte (B2) even when first signal at B0 has no conflict, and follows explicit user signal click', () => {
    const frame = makeSyntheticFrame(8, [
      { id: 'sig-clean', name: 'CleanFirstSignalAtB0', startBit: 0, bitLength: 8 },
      { id: 'sig-ov1', name: 'OverlapAtB2_Primary', startBit: 16, bitLength: 8 },
      { id: 'sig-ov2', name: 'OverlapAtB2_Secondary', startBit: 20, bitLength: 4 },
    ]);

    const overlapIds = new Set(['sig-ov1', 'sig-ov2']);
    const view = render(
      React.createElement(CommSignalBitGrid, {
        frame,
        selectedSignal: frame.signals[0],
        hasExplicitSignalSelection: false,
        onSelectSignal: vi.fn(),
        overlapIds,
        overflowIds: new Set(),
        canMoveSelected: true,
        editBlocked: false,
        onMoveSignalToBit: vi.fn(),
      }),
    );

    // First signal is clean at B0, yet local ruler automatically focuses conflicting byte B2!
    const localRuler = view.getByTestId('bit-local-ruler');
    expect(localRuler.getAttribute('data-selected-byte')).toBe('2');
    expect(view.getByTestId('bit-ruler-byte-label').textContent).toContain('B2 · bits 23–16');
    expect(view.getByTestId('bit-ruler-conflict-readout').textContent).toContain('20–23 (B2)');

    // Once user explicitly selects CleanFirstSignalAtB0, local ruler switches to B0
    view.rerender(
      React.createElement(CommSignalBitGrid, {
        frame,
        selectedSignal: frame.signals[0],
        hasExplicitSignalSelection: true,
        onSelectSignal: vi.fn(),
        overlapIds,
        overflowIds: new Set(),
        canMoveSelected: true,
        editBlocked: false,
        onMoveSignalToBit: vi.fn(),
      }),
    );
    expect(localRuler.getAttribute('data-selected-byte')).toBe('0');
    expect(view.getByTestId('bit-ruler-byte-label').textContent).toContain('B0 · bits 7–0');
  });

  test('P1-1: 64-signal 64B CAN FD frame keeps legend bounded and allows selecting B63 with bits 511–504', () => {
    const specs = Array.from({ length: 64 }, (_, byteIdx) => ({
      id: `sig-b${byteIdx}`,
      name: `Powertrain_HighPrecisionSlot_${String(byteIdx).padStart(2, '0')}_RawValue`,
      startBit: byteIdx * 8,
      bitLength: 8,
    }));
    const frame = makeSyntheticFrame(64, specs);
    const view = render(
      React.createElement(CommSignalBitGrid, {
        frame,
        selectedSignal: frame.signals[0],
        hasExplicitSignalSelection: false,
        onSelectSignal: vi.fn(),
        overlapIds: new Set(),
        overflowIds: new Set(),
        canMoveSelected: true,
        editBlocked: false,
        onMoveSignalToBit: vi.fn(),
      }),
    );

    expect(view.getByTestId('bitgrid-legend').querySelectorAll('.legend-item')).toHaveLength(64);
    expect(
      view.getByTestId('bit-byte-overview').querySelectorAll('[data-byte-index]'),
    ).toHaveLength(64);
    fireEvent.click(view.getByTestId('bit-overview-byte-63'));
    expect(view.getByTestId('bit-local-ruler').getAttribute('data-selected-byte')).toBe('63');
    expect(view.getByTestId('bit-ruler-byte-label').textContent).toContain('B63 · bits 511–504');
    expect(
      Array.from(view.getByTestId('bit-local-ruler').querySelectorAll('[data-bit-index]')).map(
        (el) => Number(el.getAttribute('data-bit-index')),
      ),
    ).toEqual([511, 510, 509, 508, 507, 506, 505, 504]);
  });

  test('formatBitRanges compresses contiguous and disjoint bit indices with byte labels', () => {
    expect(formatBitRanges([8, 9, 10, 11, 12, 13, 14, 15])).toBe('8–15 (B1)');
    expect(formatBitRanges([7, 8, 9])).toBe('7–9 (B0–B1)');
    expect(formatBitRanges([511, 504, 505])).toBe('504–505, 511 (B63)');
  });

  test('unifies RX/TX badges across Matrix, LIN, Gateway, and Testbench and enforces non-skippable Category 7 direction-color + icon audit', () => {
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

    const linTab = commView.container.querySelector('[data-testid^="comm-lin-channel-tab-"]');
    expect(linTab).not.toBeNull();
    fireEvent.click(linTab);
    const linDirBadges = commView.container.querySelectorAll('.dir-badge[data-direction]');
    expect(linDirBadges.length).toBeGreaterThan(0);
    for (const badge of linDirBadges) {
      expect(badge.textContent).toMatch(/\b(RX|TX)\b/i);
      expect(badge.querySelector('svg')).not.toBeNull();
    }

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

    // P2-3 Negative test 1: missing --direction-* tokens on :root MUST hard-fail (never silently pass)
    document.documentElement.removeAttribute('style');
    document.body.innerHTML = `
      <div>
        <span class="autra-badge dir-badge rx" data-testid="missing-token-rx" data-direction="rx" style="color: rgb(22, 76, 169); background-color: rgb(225, 233, 245);"><svg style="color: rgb(22, 76, 169); stroke: rgb(22, 76, 169);"></svg>RX</span>
      </div>
    `;
    setRect(document.querySelector('[data-testid="missing-token-rx"]'), {
      left: 10,
      top: 10,
      right: 60,
      bottom: 28,
    });
    const missingTokenAudit = auditDomHardAssertions({ doc: document, win: window });
    expect(
      missingTokenAudit.violations.some(
        (v) =>
          v.category === 'direction-color-mismatch' &&
          v.message.includes('Missing required direction CSS token'),
      ),
    ).toBe(true);

    // Positive test: exact token match including embedded SVG icon (and Testbench plain-text exception) passes cleanly
    document.documentElement.style.setProperty('--direction-rx-fg', '#164ca9');
    document.documentElement.style.setProperty('--direction-rx-bg', '#e1e9f5');
    document.documentElement.style.setProperty('--direction-tx-fg', '#005d59');
    document.documentElement.style.setProperty('--direction-tx-bg', '#dfebeb');

    document.body.innerHTML = `
      <div>
        <span class="autra-badge dir-badge rx" data-direction="rx" style="color: rgb(22, 76, 169); background-color: rgb(225, 233, 245);"><svg style="color: rgb(22, 76, 169); stroke: rgb(22, 76, 169);"></svg>RX</span>
        <span class="autra-badge gw-chip-dir tx" data-direction="tx" style="color: rgb(0, 93, 89); background-color: rgb(223, 235, 235);"><svg style="color: rgb(0, 93, 89); stroke: rgb(0, 93, 89);"></svg>Tx</span>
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

    // P2-3 Negative test 2: foreground drift + icon stroke drift + missing arrow <svg> (matrix RX & gateway TX) + missing text label ALL hard-fail
    document.body.innerHTML = `
      <div>
        <span class="autra-badge dir-badge rx" data-testid="drifted-rx" data-direction="rx" style="color: rgb(0, 93, 89); background-color: rgb(225, 233, 245);"><svg style="color: rgb(22, 76, 169); stroke: rgb(22, 76, 169);"></svg>RX</span>
        <span class="autra-badge dir-badge rx" data-testid="drifted-icon-rx" data-direction="rx" style="color: rgb(22, 76, 169); background-color: rgb(225, 233, 245);"><svg style="stroke: rgb(255, 0, 0);"></svg>RX</span>
        <span class="autra-badge dir-badge rx" data-testid="missing-icon-rx" data-direction="rx" style="color: rgb(22, 76, 169); background-color: rgb(225, 233, 245);">RX</span>
        <span class="autra-badge gw-chip-dir tx" data-testid="missing-icon-gw-tx" data-direction="tx" style="color: rgb(0, 93, 89); background-color: rgb(223, 235, 235);">Tx</span>
        <span class="autra-badge gw-chip-dir tx" data-testid="unlabeled-tx" data-direction="tx" style="color: rgb(0, 93, 89); background-color: rgb(223, 235, 235);"><svg style="color: rgb(0, 93, 89); stroke: rgb(0, 93, 89);"></svg>→</span>
      </div>
    `;
    for (const el of document.querySelectorAll('span')) {
      setRect(el, { left: 10, top: 10, right: 60, bottom: 28 });
    }
    const driftedAudit = auditDomHardAssertions({ doc: document, win: window });
    const dirViolations = driftedAudit.violations.filter(
      (v) => v.category === 'direction-color-mismatch',
    );
    expect(dirViolations).toHaveLength(5);
    expect(dirViolations.map((v) => v.selector)).toEqual([
      expect.stringContaining('drifted-rx'),
      expect.stringContaining('drifted-icon-rx'),
      expect.stringContaining('missing-icon-rx'),
      expect.stringContaining('missing-icon-gw-tx'),
      expect.stringContaining('unlabeled-tx'),
    ]);
    expect(dirViolations.find((v) => v.selector.includes('missing-icon-rx'))?.message).toContain(
      'missing its directional arrow <svg> icon',
    );
    expect(dirViolations.find((v) => v.selector.includes('missing-icon-gw-tx'))?.message).toContain(
      'missing its directional arrow <svg> icon',
    );
  });

  test('renders ComFirstTimeout cleanly across ComTimeout=0/unset/positive with qualified AUTOSAR COM §7.3.6 help copy in en & zh-CN', () => {
    const scenario = buildCanFdStressScenario({ withOverlap: false });
    const comSignals = scenario.projection.objects.filter((o) =>
      o.definitionId?.endsWith('/ComSignal'),
    );
    expect(comSignals.length).toBeGreaterThanOrEqual(3);
    // Build three ComTimeout states on the same RX frame: positive (0.15), explicit 0, and unset (absent)
    const baseFields = scenario.projection.fields.filter(
      (f) =>
        !f.definitionId?.endsWith('/ComTimeout') && !f.definitionId?.endsWith('/ComFirstTimeout'),
    );
    const timeoutStates = [
      { to: '0.15', fto: '0' },
      { to: '0', fto: '0.25' },
      { to: null, fto: '0.30' },
    ];
    const extraFields = [];
    comSignals.forEach((sig, idx) => {
      const cfg = timeoutStates[idx % timeoutStates.length];
      if (cfg.to !== null) {
        extraFields.push({
          fieldId: `f-wave2c-timeout-${idx}`,
          objectId: sig.objectId,
          definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComTimeout',
          label: 'ComTimeout',
          kind: 'float',
          writable: true,
          lowerMultiplicity: 0,
          upperMultiplicity: 1,
          enumeration: [],
          current: { state: 'explicit', value: { kind: 'float', lexeme: cfg.to } },
          default: null,
          reason: null,
        });
      }
      extraFields.push({
        fieldId: `f-wave2c-first-timeout-${idx}`,
        objectId: sig.objectId,
        definitionId: '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal/ComFirstTimeout',
        label: 'ComFirstTimeout',
        kind: 'float',
        writable: true,
        lowerMultiplicity: 0,
        upperMultiplicity: 1,
        enumeration: [],
        current: { state: 'explicit', value: { kind: 'float', lexeme: cfg.fto } },
        default: null,
        reason: null,
      });
    });

    const controller = mockController({
      capabilities: mockCapabilities({ hasWorkspace: true }),
      workspace: scenario.workspace,
      projection: {
        ...scenario.projection,
        fields: [...baseFields, ...extraFields],
      },
      integrationInspection: scenario.integrationInspection,
    });

    const view = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(CommunicationView, { controller }),
      ),
    );
    const rxRow = Array.from(view.container.querySelectorAll('[data-frame-row]')).find((row) =>
      row.querySelector('.dir-badge.rx'),
    );
    expect(rxRow).toBeTruthy();
    fireEvent.click(rxRow);

    // Zero redundant dashed blue tags; single-line right-aligned inputs display raw numeric values for all 3 ComTimeout states
    expect(view.container.querySelector('.comm-first-timeout-tag')).toBeNull();
    expect(view.container.querySelector('[data-testid^="comm-first-timeout-zero-"]')).toBeNull();
    const firstTimeoutInputs = Array.from(
      view.container.querySelectorAll('input.comm-first-timeout-input'),
    ).map((el) => el.value);
    expect(firstTimeoutInputs).toEqual(expect.arrayContaining(['0', '0.25', '0.30']));

    const guidanceEn = view.getByTestId('comm-first-timeout-guidance').textContent || '';
    expect(guidanceEn).toBe('0 disables the first-timeout deadline for this entry');
    expect(guidanceEn).not.toMatch(/0\s*=\s*wait|0\s*=\s*等首帧/i);

    const helpBtnEn = view.getByTestId('comm-first-timeout-help');
    expect(helpBtnEn.disabled).toBe(false);
    expect(helpBtnEn.tabIndex).toBeGreaterThanOrEqual(0);
    fireEvent.click(helpBtnEn);
    const helpTextEn = view.getByRole('dialog').textContent;
    fireEvent.click(helpBtnEn);
    // SWS_Com_00333 / 00291 / 00716: must explicitly qualify inactive monitoring when periodic timeout is unset or 0
    expect(helpTextEn).toContain('Monitoring is inactive when the periodic timeout is unset or 0.');
    expect(helpTextEn).toContain(
      'Once enabled, a positive first timeout starts the timer. After the first reception or the first expiry, the timer reloads with the periodic timeout.',
    );
    expect(helpTextEn).toContain(
      'Signals in the same frame without update bits share one timer using the smallest positive value for each deadline.',
    );

    // Also verify zh-CN standing copy & qualified SWS_Com_00333 help text
    previewLanguage('zh-CN');
    view.rerender(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(CommunicationView, { controller }),
      ),
    );
    expect(view.getByTestId('comm-first-timeout-guidance').textContent).toBe(
      '0 表示本项不设首帧期限',
    );
    fireEvent.click(view.getByTestId('comm-first-timeout-help'));
    const helpTextZh = view.getByRole('dialog').textContent;
    expect(helpTextZh).toBe(
      '周期超时未设或为 0 时，本项不监控。启用后，先按非零首帧期限计时。首次接收或首次超时后，按周期超时重新装载。无更新位的同帧信号共享计时，各期限分别取最小非零值。',
    );
  });

  test('#1261 P1-2: CommFrameDetailPane keeps exactly 1 keyboard-focusable ? help trigger at both 740px (compact) and 741px (table) with Esc dismiss', () => {
    const observers = [];
    const PrevRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb) {
        this.cb = cb;
        this.targets = [];
        observers.push(this);
      }
      observe(el) {
        this.targets.push(el);
      }
      disconnect() {}
    };

    try {
      const frame = makeSyntheticFrame(8, [
        { id: 'sig-1', name: 'BMS_Max_CellVolt_Value', startBit: 0, bitLength: 16 },
        { id: 'sig-2', name: 'BMS_Max_CellVolt_Valid', startBit: 16, bitLength: 1 },
      ]);
      frame.signals[0].firstTimeoutMs = 0;
      frame.signals[1].firstTimeoutMs = 250;
      const controller = mockController({
        capabilities: mockCapabilities({ hasWorkspace: true }),
      });

      const view = render(
        React.createElement(
          TooltipProvider,
          { delayDuration: 0 },
          React.createElement(CommFrameDetailPane, {
            controller,
            frame,
            selectedSignal: frame.signals[0],
            onSelectSignal: vi.fn(),
            editBlocked: false,
            handleFieldKeyDown: () => () => {},
            equivDrafts: {
              displayValue: () => '0',
              displayIdentifierValue: () => '0x123',
              stage: vi.fn(),
              stageIdentifier: vi.fn(),
              clear: vi.fn(),
            },
            idRadix: 'hex',
            narrowDetail: false,
            onOpenGatewayForRxFrame: vi.fn(),
          }),
        ),
      );

      const pane = view.getByTestId('comm-detail-pane');
      const fireWidth = (width) => {
        Object.defineProperty(pane, 'clientWidth', { configurable: true, value: width });
        act(() => {
          for (const obs of observers) {
            if (obs.targets.includes(pane)) {
              obs.cb([{ target: pane, contentRect: { width } }]);
            }
          }
        });
      };

      // At 741px (table mode): exactly 1 help button inside thead, 0 inside guidance bar
      fireWidth(741);
      const helpAt741 = view.getAllByTestId('comm-first-timeout-help');
      expect(helpAt741).toHaveLength(1);
      expect(helpAt741[0].closest('thead')).not.toBeNull();
      expect(helpAt741[0].closest('[data-testid="comm-first-timeout-guidance"]')).toBeNull();
      act(() => helpAt741[0].focus());
      expect(document.activeElement).toBe(helpAt741[0]);
      fireEvent.click(helpAt741[0]);
      expect(helpAt741[0].getAttribute('aria-expanded')).toBe('true');
      fireEvent.keyDown(helpAt741[0], { key: 'Escape' });
      expect(helpAt741[0].getAttribute('data-state')).toBe('closed');
      expect(document.activeElement).toBe(helpAt741[0]);
      fireEvent.click(helpAt741[0]);
      expect(helpAt741[0].getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(helpAt741[0]);

      // At 740px (compact card mode): exactly 1 help button moved into guidance bar, 0 trapped inside clipped thead
      fireWidth(740);
      const helpAt740 = view.getAllByTestId('comm-first-timeout-help');
      expect(helpAt740).toHaveLength(1);
      expect(helpAt740[0].closest('thead')).toBeNull();
      expect(helpAt740[0].closest('[data-testid="comm-first-timeout-guidance"]')).not.toBeNull();
      expect(helpAt740[0].disabled).toBe(false);
      expect(helpAt740[0].tabIndex).toBeGreaterThanOrEqual(0);
      act(() => helpAt740[0].focus());
      expect(document.activeElement).toBe(helpAt740[0]);
      fireEvent.click(helpAt740[0]);
      expect(helpAt740[0].getAttribute('aria-expanded')).toBe('true');
      fireEvent.keyDown(helpAt740[0], { key: 'Escape' });
      expect(helpAt740[0].getAttribute('data-state')).toBe('closed');
      expect(document.activeElement).toBe(helpAt740[0]);
      fireEvent.click(helpAt740[0]);
      expect(helpAt740[0].getAttribute('aria-expanded')).toBe('true');
      fireEvent.click(helpAt740[0]);
    } finally {
      globalThis.ResizeObserver = PrevRO;
    }
  });

  test('#1261 CSS cascade & column width AST contract prevents .cell-input width overwrite and Motorola truncation (with negative mutations)', () => {
    const commCss = readFileSync(
      resolve(import.meta.dirname, '../src/features/views/CommunicationView.css'),
      'utf8',
    );
    const domainCss = readFileSync(
      resolve(import.meta.dirname, '../src/features/views/DomainViews.css'),
      'utf8',
    );

    function assertCommCascadeContract(cssText, domainCssText) {
      const ast = parse(cssText, { parseCustomProperty: true });
      const topRules = [];
      let idx = 0;
      walk(ast, {
        visit: 'Rule',
        enter(rule) {
          if (!rule.prelude || rule.prelude.type !== 'SelectorList') return;
          const decls = new Map();
          rule.block.children.forEach((child) => {
            if (child.type === 'Declaration') {
              decls.set(child.property.toLowerCase(), generate(child.value).trim());
            }
          });
          rule.prelude.children.forEach((sel) => {
            topRules.push({
              order: idx++,
              selector: generate(sel).replace(/\s+/g, ' ').trim(),
              decls,
            });
          });
        },
      });

      const baseCellInputIdx = topRules.findIndex(
        (r) => r.selector === '.cell-input' && r.decls.get('width') === '100%',
      );
      if (baseCellInputIdx < 0) throw new Error('Missing base .cell-input { width: 100% }');

      const compoundNum = topRules.find((r) => r.selector === '.cell-input.cell-num');
      const compoundHex = topRules.find((r) => r.selector === '.cell-input.cell-hex');
      if (!compoundNum || !compoundHex) {
        throw new Error('Missing compound .cell-input.cell-num / .cell-input.cell-hex rules');
      }

      const masterStd = topRules.find((r) => r.selector === '.cell-input.comm-master-id-input');
      const masterExt = topRules.find(
        (r) => r.selector === '.cell-input.comm-master-id-input.is-ext',
      );
      if (!masterStd || masterStd.order < baseCellInputIdx) {
        throw new Error(
          '.cell-input.comm-master-id-input must be declared as compound selector after base .cell-input',
        );
      }
      const stdW = Number.parseFloat(masterStd.decls.get('width') || '999');
      const extW = Number.parseFloat(masterExt?.decls.get('width') || '999');
      if (!(stdW <= 72 && extW <= 96)) {
        throw new Error(`CAN ID input width out of bounds: std=${stdW}px, ext=${extW}px`);
      }

      const trailingBaseCellInput = topRules.some(
        (r) => r.selector === '.cell-input' && r.order > masterStd.order && r.decls.has('width'),
      );
      if (trailingBaseCellInput) {
        throw new Error('Trailing .cell-input width rule must not appear after specialized rules');
      }

      const endianCol = topRules.find((r) => r.selector === '.col-sig-endian');
      const endianFtoCol = topRules.find(
        (r) => r.selector === '.comm-signals-table.has-first-timeout .col-sig-endian',
      );
      const endianW = Number.parseFloat(endianCol?.decls.get('width') || '0');
      const endianFtoW = Number.parseFloat(endianFtoCol?.decls.get('width') || '0');
      if (endianW < 114 || endianFtoW < 114) {
        throw new Error(
          `Byte-order column too narrow for Motorola (BE): base=${endianW}px, has-first-timeout=${endianFtoW}px`,
        );
      }

      if (topRules.some((r) => r.selector.includes('comm-first-timeout-tag'))) {
        throw new Error('Obsolete .comm-first-timeout-tag rule must be deleted');
      }

      if (/^\.cell-input-(?:narrow|hex|rom)\s*\{/m.test(domainCssText)) {
        throw new Error('DomainViews.css narrow cell input rules must compound with .cell-input');
      }
    }

    expect(() => assertCommCascadeContract(commCss, domainCss)).not.toThrow();
    expect(commCss).toMatch(
      /\.cell-input\.comm-master-id-input:not\(:focus\)\s*\{[^}]*border-color: var\(--border-control\)/,
    );
    expect(commCss).toMatch(/\.comm-detail-frame-name\s*\{[^}]*max-width: 100%/);
    expect(commCss).not.toMatch(/inset 2px 0 0/);

    // Negative mutation 1: trailing .cell-input { width: 100% } after .comm-master-id-input MUST fail
    expect(() =>
      assertCommCascadeContract(`${commCss}\n.cell-input { width: 100%; }`, domainCss),
    ).toThrow(/Trailing \.cell-input/);

    // Negative mutation 2: shrinking .has-first-timeout .col-sig-endian back to 88px MUST fail
    const narrowEndianCss = commCss.replace(
      /(\.comm-signals-table\.has-first-timeout\s+\.col-sig-endian\s*\{\s*width:\s*)\d+px;/,
      '$188px;',
    );
    expect(narrowEndianCss).not.toBe(commCss);
    expect(() => assertCommCascadeContract(narrowEndianCss, domainCss)).toThrow(
      /Byte-order column too narrow/,
    );
  });

  test('#1261 P1-3: disambiguateSignalLabels prevents mid-segment A/B, three-sibling, and Value/Valid collisions in legend and narrow signal table', () => {
    // 1. Short names (<= 28 chars) display verbatim
    const bmsNames = [
      'BMS_Max_CellVolt_CSCNo',
      'BMS_Max_CellVolt_Position',
      'BMS_Max_CellVolt_Value',
      'BMS_Max_CellVolt_Valid',
    ];
    expect(disambiguateSignalLabels(bmsNames, 28)).toEqual(bmsNames);
    for (const name of bmsNames) {
      expect(formatLegendSignalName(name, bmsNames)).toBe(name);
    }

    // 2. Narrow table column budget (e.g. 20 chars at 1080x720): Value vs Valid stay 100% distinct
    const narrowBms = disambiguateSignalLabels(bmsNames, 20);
    expect(new Set(narrowBms).size).toBe(4);
    for (const label of narrowBms) expect(label.length).toBeLessThanOrEqual(20);
    expect(narrowBms[2]).toContain('Value');
    expect(narrowBms[3]).toContain('Valid');

    // 3. Mid-segment A/B pair 1 (32 chars -> 28 chars): A vs B preserved without colliding
    const hvPair = ['BMS_HV_A_CellVoltageSensor_Valid', 'BMS_HV_B_CellVoltageSensor_Valid'];
    const hvLabels = disambiguateSignalLabels(hvPair, 28);
    expect(hvLabels[0]).not.toBe(hvLabels[1]);
    expect(hvLabels[0]).toContain('A');
    expect(hvLabels[1]).toContain('B');
    expect(hvLabels[0].length).toBeLessThanOrEqual(28);
    expect(hvLabels[1].length).toBeLessThanOrEqual(28);

    // 4. Deep mid-segment A/B pair 2 (48 chars -> 28 chars): A vs B preserved cleanly
    const packPair = [
      'BMS_BatteryPack_A_CellVoltage_Measurement_Status',
      'BMS_BatteryPack_B_CellVoltage_Measurement_Status',
    ];
    const packLabels = disambiguateSignalLabels(packPair, 28);
    expect(packLabels[0]).not.toBe(packLabels[1]);
    expect(packLabels[0]).toContain('_A_');
    expect(packLabels[1]).toContain('_B_');
    expect(packLabels[0].length).toBeLessThanOrEqual(28);
    expect(packLabels[1].length).toBeLessThanOrEqual(28);

    // 5. Three-sibling mixed middle (A/B) + tail (Max/Min) differences -> all 3 unique
    const threeSiblings = [
      'BMS_BatteryPack_A_CellVoltage_Max',
      'BMS_BatteryPack_A_CellVoltage_Min',
      'BMS_BatteryPack_B_CellVoltage_Max',
    ];
    const threeLabels = disambiguateSignalLabels(threeSiblings, 24);
    expect(new Set(threeLabels).size).toBe(3);
    for (const label of threeLabels) expect(label.length).toBeLessThanOrEqual(24);
    expect(threeLabels[0]).toContain('A');
    expect(threeLabels[0]).toContain('Max');
    expect(threeLabels[1]).toContain('A');
    expect(threeLabels[1]).toContain('Min');
    expect(threeLabels[2]).toContain('B');
    expect(threeLabels[2]).toContain('Max');

    // 6. Narrow CommFrameDetailPane table renders distinct labels for Value vs Valid with full title tooltip
    const observers = [];
    const PrevRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb) {
        this.cb = cb;
        this.targets = [];
        observers.push(this);
      }
      observe(el) {
        this.targets.push(el);
      }
      disconnect() {}
    };
    try {
      const frame = makeSyntheticFrame(8, [
        { id: 's-csc', name: 'BMS_Max_CellVolt_CSCNo', startBit: 0, bitLength: 8 },
        { id: 's-pos', name: 'BMS_Max_CellVolt_Position', startBit: 8, bitLength: 8 },
        { id: 's-val', name: 'BMS_Max_CellVolt_Value', startBit: 16, bitLength: 16 },
        { id: 's-vld', name: 'BMS_Max_CellVolt_Valid', startBit: 32, bitLength: 1 },
      ]);
      frame.signals[0].firstTimeoutMs = 0;
      for (const [i, count] of [4, 6].entries()) {
        frame.signals[i].valueDescriptions = Array.from({ length: count }, (_, value) => ({
          value,
          description: 'state' + value,
        }));
      }
      const view = render(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(CommFrameDetailPane, {
            controller: mockController({ capabilities: mockCapabilities({ hasWorkspace: true }) }),
            frame,
            selectedSignal: frame.signals[0],
            onSelectSignal: vi.fn(),
            editBlocked: false,
            handleFieldKeyDown: () => () => {},
            equivDrafts: {
              displayValue: () => '0',
              displayIdentifierValue: () => '0x123',
              stage: vi.fn(),
              stageIdentifier: vi.fn(),
              clear: vi.fn(),
            },
            idRadix: 'hex',
            narrowDetail: false,
            onOpenGatewayForRxFrame: vi.fn(),
          }),
        ),
      );
      const pane = view.getByTestId('comm-detail-pane');
      Object.defineProperty(pane, 'clientWidth', { configurable: true, value: 752 });
      act(() => {
        for (const obs of observers) {
          if (obs.targets.includes(pane)) {
            obs.cb([{ target: pane, contentRect: { width: 752 } }]);
          }
        }
      });
      const renderedCells = Array.from(
        view.container.querySelectorAll('.comm-sig-name-td [data-signal-name]'),
      );
      const texts = renderedCells.map((el) => el.textContent?.trim());
      expect(new Set(texts).size).toBe(4);
      expect(renderedCells.every((el) => el.tabIndex === 0)).toBe(true);
      expect(texts[0]).toContain('CSCNo');
      expect(texts[1]).toContain('Position');
      expect(view.container.querySelectorAll('.comm-sig-val-tag')).toHaveLength(2);
      expect(texts[2]).toContain('Value');
      expect(texts[3]).toContain('Valid');
      expect(renderedCells[2].getAttribute('title')).toBe('BMS_Max_CellVolt_Value');
      expect(renderedCells[3].getAttribute('title')).toBe('BMS_Max_CellVolt_Valid');
    } finally {
      globalThis.ResizeObserver = PrevRO;
    }
  });
});

test('signal labels retain astral code points in head, distinguishing segment, suffix and fallback', () => {
  const names = [
    'BMS_🚙_Temperature_First_🟢',
    'BMS_🚙_Temperature_Second_🟢',
    'BMS_🚙_Temperature_First_🔴',
    '🚗'.repeat(18) + 'a',
    '🚗'.repeat(18) + 'b',
  ];
  for (let budget = 7; budget <= 26; budget++) {
    const labels = disambiguateSignalLabels(names, budget);
    expect(new Set(labels).size).toBe(names.length);
    for (const label of labels) {
      expect(Array.from(label).length).toBeLessThanOrEqual(budget);
      expect(label).not.toMatch(/[\uD800-\uDFFF]/u);
    }
  }
});

test('draft viewport audit catches a clipped third row and a sticky header stealing either action', () => {
  document.body.innerHTML = `<div class="document-content"><div class="comm-stage">
    <div class="comm-signals-table-wrap"><table><thead><tr><th>Signal</th></tr></thead>
    <tbody>${'<tr data-signal-row><td></td></tr>'.repeat(3)}</tbody></table></div>
    <div class="batch-bar"><div class="batch-actions"><button><span>Preview</span></button><button>Revert</button></div></div>
    </div></div>`;
  const box = (el, top, bottom, left = 0) => setRect(el, { left, right: left + 60, top, bottom });
  box(document.querySelector('.document-content'), 76, 430);
  const wrap = document.querySelector('.comm-signals-table-wrap');
  box(wrap, 230, 390);
  box(document.querySelector('th'), 230, 270);
  document.querySelectorAll('tbody tr').forEach((row, i) => box(row, 270 + i * 40, 310 + i * 40));
  box(document.querySelector('.batch-bar'), 390, 430);
  const [preview, revert] = document.querySelectorAll('button');
  box(preview, 395, 420, 100);
  box(revert, 395, 420, 200);
  const doc = {
    querySelector: (selector) => document.querySelector(selector),
    elementFromPoint: (x) => (x < 200 ? preview.firstChild : revert),
  };
  expect(auditDraftViewport(doc)).toEqual([]);
  box(wrap, 230, 389);
  doc.elementFromPoint = () => document.querySelector('th');
  expect(auditDraftViewport(doc)).toEqual([
    'Only 2 complete signal rows',
    'Preview hit TH',
    'Revert hit TH',
  ]);
});

const undo = { code: 'KeyZ', key: 'z', ctrlKey: true };

function renderDraftMatrix() {
  const fixture = buildBasicViewFixtures().find((f) => f.state === 'bms-prefix-first-timeout');
  const { workspace, projection, integrationInspection } = fixture.buildSession({
    theme: 'dark',
    language: 'en',
  });
  const stateRef = {
    current: mockController({
      workspace,
      projection,
      capabilities: mockCapabilities({ hasWorkspace: true }),
      native: false,
    }),
  };
  const patchState = (patch) => {
    stateRef.current = { ...stateRef.current, ...patch };
  };
  const call = vi.fn(async (command, args) => {
    if (command === 'inspect_integration') return integrationInspection;
    if (command === 'workspace_view') return { ...workspace, dirty: true };
    const [change] = args.changeSet.changes;
    if (command === 'prepare_configuration_change') {
      if (change.changeId === 'f-val-pos' && change.value.value.lexeme === '7')
        throw new Error('BMS_PackTotalCurrent overlaps BMS_MainPosContactorCommand');
      return { changeRevision: 'accepted' };
    }
    const applied = structuredClone(projection);
    applied.fields.find((field) => field.fieldId === change.changeId).current = change.value;
    return { projection: { ...applied, dirty: true }, createdIds: [] };
  });
  const editing = createBatchEditing(
    {
      stateRef,
      patchState,
      call,
      field: (key) => (value) => patchState({ [key]: value }),
      running: { current: false },
      epoch: { current: 1 },
      capabilitiesRef: { current: stateRef.current.capabilities },
      changeConfirmation: { current: null },
    },
    { invalidateAfterEdit: vi.fn(), acceptIntegration: vi.fn() },
  );
  let projectKey = 'project:/a.autra';
  const renderMatrix = (showMatrix = true) => {
    const controller = { ...stateRef.current, ...editing };
    controller.commands = workbenchCommands(controller);
    return React.createElement(
      ViewNavigationMemoryProvider,
      { projectKey },
      showMatrix ? React.createElement(CommunicationView, { key: projectKey, controller }) : null,
    );
  };
  const view = render(renderMatrix());
  const input = (id) => view.container.querySelector('[data-field-id="' + id + '"]');
  const refresh = () => view.rerender(renderMatrix());
  const edit = (id, value) => {
    fireEvent.change(input(id), { target: { value } });
    refresh();
  };
  const remount = (nextProject = projectKey) => {
    view.rerender(renderMatrix(false));
    projectKey = nextProject;
    refresh();
  };
  return { view, input, edit, refresh, remount, editing, stateRef, call };
}

test.each(['Control+Z', 'Revert'])(
  '%s drops a rejected 23 → 7 overlap and preserves the applied initial value',
  async (method) => {
    const { view, input, edit, refresh, editing, stateRef, call } = renderDraftMatrix();
    expect(view.container.querySelector('.comm-subhead-hint')).toBeNull();
    fireEvent.click(view.getByTestId('comm-detail-tab-bitgrid'));
    expect(view.container.querySelector('.bitgrid-header .comm-subhead-hint')).not.toBeNull();
    expect(view.container.querySelector('.bitgrid-key-hint').textContent).not.toContain('· ·');
    fireEvent.click(view.getByTestId('comm-detail-tab-signals'));
    edit('f-val-ini', '9');
    expect(await editing.applyField('f-val-ini')).toBe(true);
    refresh();

    act(() => input('f-bms3d1-id').focus());
    edit('f-bms3d1-id', '0x3D2');
    act(() => input('f-bms3d1-id').blur());
    const [otherFrame] = stateRef.current.changes;
    expect(otherFrame.changeId).toBe('f-bms3d1-id');
    fireEvent.click(input('f-bms2d5-id').closest('tr'));
    edit('f-val-pos', '7');
    expect(await editing.applyField('f-val-pos')).toBe(false);
    refresh();
    expect(stateRef.current.notice.fieldId).toBe('f-val-pos');
    expect(input('f-val-pos').value).toBe('7');
    expect(input('f-val-pos').closest('tr').classList.contains('row-error')).toBe(true);
    act(() => input('f-val-pos').focus());
    expect(fireEvent.keyDown(input('f-val-pos'), undo)).toBe(true);
    expect(stateRef.current.changes).toHaveLength(2);
    act(() => input('f-val-pos').blur());
    if (method === 'Control+Z') {
      expect(fireEvent.keyDown(document.body, undo)).toBe(false);
      refresh();
      expect(stateRef.current.changes).toEqual([otherFrame]);
      expect(input('f-bms3d1-id').value).toBe('0x3D2');
      expect(input('f-val-pos').value).toBe('23');
      expect(input('f-val-ini').value).toBe('9');
      expect(stateRef.current.fieldErrors).toEqual({});
      expect(stateRef.current.notice).toBeNull();
      expect(fireEvent.keyDown(document.body, undo)).toBe(false);
    } else {
      fireEvent.click(view.container.querySelector('.batch-actions button:last-child'));
    }
    refresh();
    expect(stateRef.current.changes).toEqual([]);
    expect(stateRef.current.fieldErrors).toEqual({});
    expect(input('f-bms3d1-id').value).toBe('0x3D1');
    expect(input('f-val-pos').value).toBe('23');
    expect(input('f-val-ini').value).toBe('9');
    expect(call.mock.calls.filter(([cmd]) => cmd === 'apply_configuration_change')).toHaveLength(1);
    expect(call.mock.calls.map(([cmd]) => cmd)).not.toContain('undo_workspace');
    expect(fireEvent.keyDown(document.body, undo)).toBe(true);
  },
);

test('matrix undo follows last edit even when a field is replaced in place or resubmitted', async () => {
  const { edit, refresh, remount, stateRef, editing } = renderDraftMatrix();
  edit('f-val-ini', '1');
  edit('f-val-pos', '7');
  edit('f-val-ini', '2');
  expect(fireEvent.keyDown(document.body, undo)).toBe(false);
  refresh();
  expect(stateRef.current.changes.map((c) => c.changeId)).toEqual(['f-val-pos']);

  edit('f-val-ini', '3');
  expect(await editing.applyField('f-val-pos')).toBe(false);
  refresh();
  edit('f-val-ini', '4');
  remount();
  expect(fireEvent.keyDown(document.body, undo)).toBe(false);
  refresh();
  expect(stateRef.current.changes.map((c) => c.changeId)).toEqual(['f-val-pos']);
  edit('f-val-ini', '5');
  expect(await editing.applyField('f-val-pos')).toBe(false);
  refresh();
  expect(fireEvent.keyDown(document.body, undo)).toBe(false);
  expect(stateRef.current.changes.map((c) => c.changeId)).toEqual(['f-val-ini']);
});

test('matrix undo leaves redo, modal shortcuts and non-matrix drafts alone', () => {
  const { edit, refresh, stateRef, editing } = renderDraftMatrix();
  edit('f-val-pos', '7');
  const unrelated = {
    ...stateRef.current.changes[0],
    changeId: 'other',
    field: { kind: 'existing', fieldId: 'other' },
  };
  editing.stageChange(unrelated);
  refresh();
  expect(fireEvent.keyDown(document.body, { ...undo, shiftKey: true })).toBe(true);
  for (const role of ['dialog', 'menu', 'listbox']) {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', role);
    document.body.append(overlay);
    expect(fireEvent.keyDown(document.body, undo)).toBe(true);
    overlay.remove();
  }
  expect(stateRef.current.changes).toHaveLength(2);
  expect(fireEvent.keyDown(document.body, undo)).toBe(false);
  refresh();
  expect(stateRef.current.changes).toEqual([unrelated]);
  expect(fireEvent.keyDown(document.body, undo)).toBe(true);
});

test.each([
  ['same project', 'project:/a.autra', 'f-val-pos'],
  ['different project', 'project:/b.autra', 'f-val-ini'],
])('matrix undo after remount respects edit order scoped to the %s', (_, project, remaining) => {
  const { edit, input, refresh, remount, stateRef, call } = renderDraftMatrix();
  edit('f-val-ini', '1');
  edit('f-val-pos', '7');
  edit('f-val-ini', '2');
  const batch = stateRef.current.changes;
  expect(batch.map((change) => change.changeId)).toEqual(['f-val-ini', 'f-val-pos']);
  // Reuse even the same draft objects to ensure only the project key isolates the order.
  remount(project);
  expect(input('f-val-ini').value).toBe('2');
  expect(input('f-val-pos').value).toBe('7');
  expect(fireEvent.keyDown(document.body, undo)).toBe(false);
  refresh();
  expect(stateRef.current.changes).toEqual(batch.filter((change) => change.changeId === remaining));
  expect(input('f-val-ini').value).toBe(remaining === 'f-val-ini' ? '2' : '0');
  expect(input('f-val-pos').value).toBe(remaining === 'f-val-pos' ? '7' : '23');
  expect(fireEvent.keyDown(document.body, undo)).toBe(false);
  refresh();
  expect(stateRef.current.changes).toEqual([]);
  expect(input('f-val-pos').value).toBe('23');
  expect(input('f-val-ini').value).toBe('0');
  expect(call.mock.calls.map(([cmd]) => cmd)).not.toContain('undo_workspace');
});
