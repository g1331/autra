// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage } from '../src/i18n';
import { TooltipProvider } from '../src/shared/ui';
import {
  REFERENCE_LIST_INITIAL_LIMIT,
  REFERENCE_LIST_LOAD_STEP,
  SmartReferenceCombobox,
} from '../src/features/editing/SmartReferenceCombobox';
import { auditConfigurationViewAssertions } from './ui-review/configuration-assertions.mjs';

const originalScrollIntoView = Element.prototype.scrollIntoView;

afterEach(() => {
  cleanup();
  previewLanguage('zh-CN');
  Element.prototype.scrollIntoView = originalScrollIntoView;
  document.body.innerHTML = '';
});

function withProviders(node) {
  return createElement(TooltipProvider, null, node);
}

function makeCandidateFixture(count = 350) {
  const defPdu = '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu';
  const defTx = '/AUTOSAR/EcucDefs/CanIf/CanIfInitCfg/CanIfTxPduCfg';
  const defTxRef = `${defTx}/CanIfTxPduRef`;
  const targets = [];
  const objects = [
    {
      objectId: 'canif-tx-0',
      parentId: 'canif-init',
      sourceId: 'src-ecuc',
      path: '/Configuration/CanIf/CanIfInitCfg/TxPdu0',
      shortName: 'TxPdu0',
      kind: 'ECUC-CONTAINER-VALUE',
      definitionId: defTx,
      writable: true,
      reason: null,
    },
  ];
  for (let i = 1; i <= count; i += 1) {
    const padded = String(i).padStart(4, '0');
    const id = `pdu-${padded}`;
    const path = `/Configuration/EcuC/BusA/EcucPdu_${padded}`;
    const shortName = `EcucPdu_${padded}`;
    targets.push({
      targetId: id,
      path,
      shortName,
      dest: 'ECUC-CONTAINER-VALUE',
      definitionId: defPdu,
    });
    if (i <= 5 || i === 100 || i === 101 || i === 200 || i === 201) {
      objects.push({
        objectId: id,
        parentId: 'ecuc-bus-a',
        sourceId: 'src-ecuc',
        path,
        shortName,
        kind: 'ECUC-CONTAINER-VALUE',
        definitionId: defPdu,
        writable: true,
        reason: null,
      });
    }
  }
  const field = {
    fieldId: 'f-tx-ref',
    objectId: 'canif-tx-0',
    definitionId: defTxRef,
    elementKind: 'ECUC-REFERENCE-VALUE',
    kind: 'reference',
    lowerMultiplicity: 1,
    upperMultiplicity: 1,
    unit: null,
    minimum: null,
    maximum: null,
    enumeration: [],
    defaultValue: null,
    defaultOrigin: null,
    referenceDestinations: ['ECUC-CONTAINER-VALUE'],
    description: null,
    writable: true,
    reason: null,
    current: { state: 'absent' },
    reference: { state: 'absent' },
    linkedEdit: null,
    provenance: { kind: 'userExplicit' },
  };
  const projection = {
    workspaceEpoch: 'epoch-1356-r2',
    inputFingerprint: '1:0',
    definitionFingerprint: 'defs-1356-r2',
    release: 'R24-11',
    profile: 'singlecore-ecu-v1',
    projectPath: '/workspace/demo/LargeR2.autra',
    sources: [
      {
        sourceId: 'src-ecuc',
        path: '/workspace/demo/ecuc.arxml',
        role: 'ecuc',
        readonly: false,
        sha256: 'sha-r2',
      },
    ],
    objects,
    fields: [field],
    references: [],
    diagnostics: [],
    validation: [],
    issues: [],
    capabilities: [],
    extensionDefinitions: [],
    acceptedExtensionDefinitions: [],
    dirty: false,
    referenceTargetsByDefinition: { [defTxRef]: targets },
  };
  return { projection, targets, field };
}

describe('SmartReferenceCombobox R2 keyboard isolation for Show More button (P1-01, #1356)', () => {
  test.each([
    ['Enter', { key: 'Enter' }],
    ['Space', { key: ' ' }],
  ])(
    'focusing Show More button and pressing %s expands 100 -> 200 without cmdk selection, keeps popover open, and restores search focus',
    (_label, keyInit) => {
      const { projection, targets, field } = makeCandidateFixture(350);
      const onSelectCandidate = vi.fn();

      render(
        withProviders(
          createElement(SmartReferenceCombobox, {
            projection,
            changes: [],
            field,
            reference: { state: 'absent' },
            candidates: targets,
            name: 'CanIfTxPduRef',
            id: `combo-show-more-${keyInit.key === ' ' ? 'space' : 'enter'}`,
            invalid: false,
            onSelectCandidate,
            onRemoveReference: vi.fn(),
            onSelectObject: vi.fn(),
          }),
        ),
      );

      fireEvent.click(document.querySelector('button.ref-combo-trigger[data-field-id="f-tx-ref"]'));
      const popover = document.querySelector('[data-testid="ref-combo-popover-f-tx-ref"]');
      expect(popover).not.toBeNull();
      expect(popover.querySelectorAll('[cmdk-item]').length).toBe(REFERENCE_LIST_INITIAL_LIMIT);

      const input = popover.querySelector('.ref-combo-search-input');
      const showMoreBtn = within(popover).getByTestId('ref-combo-show-more-btn');
      // Structurally isolated outside [cmdk-root] so cmdk never hijacks Enter/Space/navigation keys
      expect(showMoreBtn.closest('[cmdk-root]')).toBeNull();

      // Simulate Tabbing / moving real focus onto the Show More button
      showMoreBtn.focus();
      expect(document.activeElement).toBe(showMoreBtn);

      // Dispatch Enter / Space on focused Show More button
      const notPrevented = fireEvent.keyDown(showMoreBtn, keyInit);
      expect(notPrevented).toBe(false);

      // Window expanded exactly once (100 -> 200), popover remains open, focus returns to search input, 0 accidental selections
      expect(document.querySelector('[data-testid="ref-combo-popover-f-tx-ref"]')).not.toBeNull();
      expect(popover.querySelectorAll('[cmdk-item]').length).toBe(
        REFERENCE_LIST_INITIAL_LIMIT + REFERENCE_LIST_LOAD_STEP,
      );
      expect(document.activeElement).toBe(input);
      expect(onSelectCandidate).toHaveBeenCalledTimes(0);

      // Repeat keydown with repeat=true does not double-expand
      showMoreBtn.focus();
      fireEvent.keyDown(showMoreBtn, { ...keyInit, repeat: true });
      expect(popover.querySelectorAll('[cmdk-item]').length).toBe(
        REFERENCE_LIST_INITIAL_LIMIT + REFERENCE_LIST_LOAD_STEP,
      );
      expect(onSelectCandidate).toHaveBeenCalledTimes(0);
    },
  );
});

describe('SmartReferenceCombobox R2 cross-window ArrowDown scroll & aria-activedescendant sync (P1-02, #1356)', () => {
  test('crossing 100 -> 101 and 200 -> 201 via ArrowDown keeps search focus, syncs aria-activedescendant, scrolls active item into view, and commits the exact highlighted item on Enter', () => {
    const scrollCalls = [];
    Element.prototype.scrollIntoView = vi.fn(function (options) {
      scrollCalls.push({
        targetId: this.getAttribute?.('data-target-id') ?? null,
        id: this.id || null,
        options,
      });
    });

    const { projection, targets, field } = makeCandidateFixture(260);
    const onSelectCandidate = vi.fn();

    render(
      withProviders(
        createElement(SmartReferenceCombobox, {
          projection,
          changes: [],
          field,
          reference: { state: 'absent' },
          candidates: targets,
          name: 'CanIfTxPduRef',
          id: 'combo-cross-window-sync',
          invalid: false,
          onSelectCandidate,
          onRemoveReference: vi.fn(),
          onSelectObject: vi.fn(),
        }),
      ),
    );

    fireEvent.click(document.querySelector('button.ref-combo-trigger[data-field-id="f-tx-ref"]'));
    const popover = document.querySelector('[data-testid="ref-combo-popover-f-tx-ref"]');
    const input = popover.querySelector('.ref-combo-search-input');
    const list = popover.querySelector('[cmdk-list]');
    input.focus();
    expect(document.activeElement).toBe(input);
    expect(popover.querySelectorAll('[cmdk-item]').length).toBe(100);

    // Step normally from item #1 -> #2, then jump to the end of window 1 (#100) via End
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(
      popover.querySelector('[cmdk-item][data-selected="true"]')?.getAttribute('data-target-id'),
    ).toBe('pdu-0002');
    fireEvent.keyDown(input, { key: 'End' });
    const item100 = popover.querySelector('[cmdk-item][data-selected="true"]');
    expect(item100?.getAttribute('data-target-id')).toBe('pdu-0100');
    expect(input.getAttribute('aria-activedescendant')).toBe(item100.id);
    expect(list.getAttribute('aria-activedescendant')).toBe(item100.id);
    expect(document.activeElement).toBe(input);

    // Cross first window boundary: 100 -> 101
    scrollCalls.length = 0;
    fireEvent.keyDown(input, { key: 'ArrowDown' });

    expect(popover.querySelectorAll('[cmdk-item]').length).toBe(200);
    const item101 = popover.querySelector('[cmdk-item][data-selected="true"]');
    expect(item101).not.toBeNull();
    expect(item101.getAttribute('data-target-id')).toBe('pdu-0101');
    expect(item101.id).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-activedescendant')).toBe(item101.id);
    expect(list.getAttribute('aria-activedescendant')).toBe(item101.id);
    expect(
      scrollCalls.some(
        (call) =>
          call.targetId === 'pdu-0101' &&
          call.id === item101.id &&
          call.options?.block === 'nearest',
      ),
    ).toBe(true);

    // Confirm continuous navigation into window 2 (#101 -> #102), then jump to end of window 2 (#200)
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(
      popover.querySelector('[cmdk-item][data-selected="true"]')?.getAttribute('data-target-id'),
    ).toBe('pdu-0102');
    fireEvent.keyDown(input, { key: 'End' });
    const item200 = popover.querySelector('[cmdk-item][data-selected="true"]');
    expect(item200?.getAttribute('data-target-id')).toBe('pdu-0200');
    expect(input.getAttribute('aria-activedescendant')).toBe(item200.id);

    // Cross second window boundary: 200 -> 201
    scrollCalls.length = 0;
    fireEvent.keyDown(input, { key: 'ArrowDown' });

    expect(popover.querySelectorAll('[cmdk-item]').length).toBe(260);
    const item201 = popover.querySelector('[cmdk-item][data-selected="true"]');
    expect(item201).not.toBeNull();
    expect(item201.getAttribute('data-target-id')).toBe('pdu-0201');
    expect(item201.id).toBeTruthy();
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-activedescendant')).toBe(item201.id);
    expect(list.getAttribute('aria-activedescendant')).toBe(item201.id);
    expect(
      scrollCalls.some(
        (call) =>
          call.targetId === 'pdu-0201' &&
          call.id === item201.id &&
          call.options?.block === 'nearest',
      ),
    ).toBe(true);

    // Pressing Enter commits the exact highlighted item (#201)
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSelectCandidate).toHaveBeenCalledTimes(1);
    expect(onSelectCandidate.mock.calls[0][0]).toMatchObject({
      targetId: 'pdu-0201',
      shortName: 'EcucPdu_0201',
    });
  });
});

describe('configuration-assertions.mjs required controls negative & positive self-tests (P2-01, #1356)', () => {
  function mockRect(el, { left, top, right, bottom }) {
    if (!el) return;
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

  function setupViewport(width = 1080, height = 720) {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  }

  function mountCompliantGroupedCards() {
    setupViewport();
    document.body.innerHTML = `
      <header class="menubar">
        <button type="button" data-testid="topbar-file">文件</button>
      </header>
      <div class="configuration-document">
        <section data-parameter-group="attention">
          <div class="parameter-card">
            <span class="param-name">CanIfTxPduCanId</span>
            <span class="autra-badge param-provenance-badge">手动显式</span>
          </div>
        </section>
        <section data-parameter-group="core">
          <div class="parameter-card">
            <span class="param-name">CanIfTxPduRef</span>
            <span class="autra-badge param-provenance-badge">DBC 派生</span>
            <div class="param-lock-strip">只读锁</div>
          </div>
        </section>
        <section data-parameter-group="default">
          <div class="parameter-card">
            <span class="param-name">CanIfTxPduPnFilterPdu</span>
            <span class="autra-badge param-provenance-badge">默认值</span>
          </div>
        </section>
      </div>
    `;
    mockRect(document.querySelector('[data-testid="topbar-file"]'), {
      left: 12,
      top: 6,
      right: 76,
      bottom: 34,
    });
    mockRect(document.querySelector('.configuration-document'), {
      left: 0,
      top: 40,
      right: 1080,
      bottom: 720,
    });
    for (const sel of [
      '[data-parameter-group="attention"]',
      '[data-parameter-group="core"]',
      '[data-parameter-group="default"]',
    ]) {
      mockRect(document.querySelector(sel), { left: 16, top: 60, right: 980, bottom: 200 });
    }
    for (const el of document.querySelectorAll('.param-name')) {
      mockRect(el, { left: 20, top: 70, right: 220, bottom: 90 });
    }
    for (const el of document.querySelectorAll('.autra-badge')) {
      mockRect(el, { left: 240, top: 70, right: 320, bottom: 90 });
    }
    mockRect(document.querySelector('.param-lock-strip'), {
      left: 20,
      top: 100,
      right: 320,
      bottom: 124,
    });
  }

  function mountCompliantLargeCombobox() {
    setupViewport();
    document.body.innerHTML = `
      <header class="menubar">
        <button type="button" data-testid="topbar-file">文件</button>
      </header>
      <div class="configuration-document">
        <div class="parameter-card">
          <span class="param-name">CanIfTxPduRef</span>
          <span class="autra-badge">DBC 派生</span>
        </div>
      </div>
      <div class="ref-combo-popover">
        <input class="ref-combo-search-input" />
        <span data-testid="ref-combo-count">1200 / 1200</span>
        ${Array.from({ length: 100 }, (_, i) => `<div cmdk-item="" data-idx="${i}">Item ${i}</div>`).join('')}
        <div data-testid="ref-combo-window-bar">
          <button data-testid="ref-combo-show-more-btn">显示更多 (+100)</button>
        </div>
        <aside data-testid="ref-combo-inline-peek">
          <button data-testid="reference-peek-jump">跳转到目标</button>
        </aside>
        <button data-testid="ref-combo-remove-btn">移除引用</button>
      </div>
    `;
    mockRect(document.querySelector('[data-testid="topbar-file"]'), {
      left: 12,
      top: 6,
      right: 76,
      bottom: 34,
    });
    mockRect(document.querySelector('.configuration-document'), {
      left: 0,
      top: 40,
      right: 1080,
      bottom: 720,
    });
    mockRect(document.querySelector('.param-name'), { left: 20, top: 60, right: 200, bottom: 80 });
    mockRect(document.querySelector('.autra-badge'), {
      left: 210,
      top: 60,
      right: 280,
      bottom: 80,
    });
    mockRect(document.querySelector('.ref-combo-popover'), {
      left: 520,
      top: 180,
      right: 960,
      bottom: 640,
    });
    mockRect(document.querySelector('.ref-combo-search-input'), {
      left: 530,
      top: 190,
      right: 880,
      bottom: 222,
    });
    mockRect(document.querySelector('[data-testid="ref-combo-window-bar"]'), {
      left: 524,
      top: 400,
      right: 956,
      bottom: 430,
    });
    mockRect(document.querySelector('[data-testid="ref-combo-show-more-btn"]'), {
      left: 840,
      top: 404,
      right: 950,
      bottom: 426,
    });
    mockRect(document.querySelector('[data-testid="ref-combo-inline-peek"]'), {
      left: 524,
      top: 432,
      right: 956,
      bottom: 590,
    });
    mockRect(document.querySelector('[data-testid="reference-peek-jump"]'), {
      left: 840,
      top: 560,
      right: 948,
      bottom: 584,
    });
    mockRect(document.querySelector('[data-testid="ref-combo-remove-btn"]'), {
      left: 840,
      top: 604,
      right: 948,
      bottom: 632,
    });
  }

  function mountCompliantStructureEditor() {
    setupViewport();
    document.body.innerHTML = `
      <header class="menubar">
        <button type="button" data-testid="topbar-file">文件</button>
      </header>
      <div class="configuration-document"></div>
      <div class="structure-editor">
        <button type="button" class="ref-combo-trigger">选择目标</button>
      </div>
      <div class="ref-combo-popover">
        <input class="ref-combo-search-input" />
        <div cmdk-item="" data-pending-target="true">
          <span class="autra-badge">待创建</span>
        </div>
        <div cmdk-item="">ExistingTarget</div>
      </div>
    `;
    mockRect(document.querySelector('[data-testid="topbar-file"]'), {
      left: 12,
      top: 6,
      right: 76,
      bottom: 34,
    });
    mockRect(document.querySelector('.configuration-document'), {
      left: 0,
      top: 40,
      right: 1080,
      bottom: 720,
    });
    mockRect(document.querySelector('.structure-editor button.ref-combo-trigger'), {
      left: 720,
      top: 120,
      right: 980,
      bottom: 152,
    });
    mockRect(document.querySelector('.ref-combo-popover'), {
      left: 520,
      top: 180,
      right: 960,
      bottom: 520,
    });
    mockRect(document.querySelector('.ref-combo-search-input'), {
      left: 530,
      top: 190,
      right: 880,
      bottom: 222,
    });
    mockRect(document.querySelector('.ref-combo-popover .autra-badge'), {
      left: 820,
      top: 236,
      right: 880,
      bottom: 256,
    });
  }

  test('passes with zero violations on all three compliant configuration fixtures', () => {
    mountCompliantGroupedCards();
    expect(
      auditConfigurationViewAssertions({
        doc: document,
        win: window,
        fixtureId: 'configuration/grouped-cards-provenance-locks',
      }).violations,
    ).toEqual([]);

    mountCompliantLargeCombobox();
    expect(
      auditConfigurationViewAssertions({
        doc: document,
        win: window,
        fixtureId: 'configuration/smart-ref-combobox-large-and-peek',
      }).violations,
    ).toEqual([]);

    mountCompliantStructureEditor();
    expect(
      auditConfigurationViewAssertions({
        doc: document,
        win: window,
        fixtureId: 'configuration/structure-editor-searchable-ref',
      }).violations,
    ).toEqual([]);
  });

  test.each([
    ['topbar button', 'header.menubar', 'config-topbar-missing'],
    ['parameter field names', '.param-name', 'config-param-name-missing'],
    ['badges', '.autra-badge', 'config-badge-missing'],
  ])(
    'grouped-cards fixture reports explicit violation when required %s are removed',
    (_label, removeSelector, expectedCategory) => {
      mountCompliantGroupedCards();
      for (const node of document.querySelectorAll(removeSelector)) {
        node.remove();
      }
      const audit = auditConfigurationViewAssertions({
        doc: document,
        win: window,
        fixtureId: 'configuration/grouped-cards-provenance-locks',
      });
      expect(audit.checked).toBe(true);
      expect(audit.violations.length).toBeGreaterThan(0);
      expect(audit.violations.map((v) => v.category)).toContain(expectedCategory);
    },
  );

  test('large-combobox fixture also flags hidden (display: none) required controls instead of silently skipping', () => {
    mountCompliantLargeCombobox();
    const showMore = document.querySelector('[data-testid="ref-combo-show-more-btn"]');
    showMore.style.display = 'none';
    const removeBtn = document.querySelector('[data-testid="ref-combo-remove-btn"]');
    removeBtn.style.display = 'none';
    const audit = auditConfigurationViewAssertions({
      doc: document,
      win: window,
      fixtureId: 'configuration/smart-ref-combobox-large-and-peek',
    });
    const categories = audit.violations.map((v) => v.category);
    expect(categories).toContain('config-combobox-show-more-missing');
    expect(categories).toContain('config-combobox-remove-missing');
  });

  test.each([
    ['search input', '.ref-combo-search-input', 'config-combobox-search-missing'],
    [
      'show-more button',
      '[data-testid="ref-combo-show-more-btn"]',
      'config-combobox-show-more-missing',
    ],
    [
      'remove reference button',
      '[data-testid="ref-combo-remove-btn"]',
      'config-combobox-remove-missing',
    ],
    ['inline Peek jump button', '[data-testid="reference-peek-jump"]', 'config-peek-jump-missing'],
    ['parameter field name', '.param-name', 'config-param-name-missing'],
    ['badge', '.autra-badge', 'config-badge-missing'],
    ['topbar control', 'header.menubar', 'config-topbar-missing'],
  ])(
    'large-combobox fixture reports explicit violation when required %s is removed (no silent skip)',
    (_label, removeSelector, expectedCategory) => {
      mountCompliantLargeCombobox();
      for (const node of document.querySelectorAll(removeSelector)) {
        node.remove();
      }
      const audit = auditConfigurationViewAssertions({
        doc: document,
        win: window,
        fixtureId: 'configuration/smart-ref-combobox-large-and-peek',
      });
      expect(audit.checked).toBe(true);
      expect(audit.violations.length).toBeGreaterThan(0);
      expect(audit.violations.map((v) => v.category)).toContain(expectedCategory);
    },
  );

  test.each([
    [
      'StructureEditor reference trigger',
      '.structure-editor button.ref-combo-trigger',
      'config-structure-combobox-missing',
    ],
    ['StructureEditor open popover', '.ref-combo-popover', 'config-structure-popover-missing'],
    [
      'StructureEditor popover search input',
      '.ref-combo-search-input',
      'config-combobox-search-missing',
    ],
    ['StructureEditor topbar', 'header.menubar', 'config-topbar-missing'],
  ])(
    'structure-editor fixture reports explicit violation when required %s is removed',
    (_label, removeSelector, expectedCategory) => {
      mountCompliantStructureEditor();
      for (const node of document.querySelectorAll(removeSelector)) {
        node.remove();
      }
      const audit = auditConfigurationViewAssertions({
        doc: document,
        win: window,
        fixtureId: 'configuration/structure-editor-searchable-ref',
      });
      expect(audit.checked).toBe(true);
      expect(audit.violations.length).toBeGreaterThan(0);
      expect(audit.violations.map((v) => v.category)).toContain(expectedCategory);
    },
  );
});
