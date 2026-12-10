// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage } from '../src/i18n';
import { ArchitectureCanvas } from '../src/features/views/ArchitectureCanvas';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { DiagnosticsView } from '../src/features/views/DiagnosticsView';
import { SchedulingView } from '../src/features/views/SchedulingView';
import { TestbenchView } from '../src/features/views/TestbenchView';
import { ConfigurationDocument } from '../src/features/editing/ContainerView';
import { IntegrationPanel } from '../src/features/editing/IntegrationPanel';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import { SourceEntry } from '../src/features/project/SourceEntry';
import { SettingsPage } from '../src/features/settings/SettingsPage';
import { stageDefaults } from '../src/features/delivery/stages';
import { initialState } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';
import { workbenchStyles } from './support/workbench-styles.mjs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn() }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

afterEach(() => {
  cleanup();
  previewLanguage('system');
});

function makeController(overrides = {}) {
  const projection = {
    inputFingerprint: 'fp:1',
    profile: 'controlled-v1',
    release: 'R24-11',
    dirty: false,
    sources: [],
    objects: [],
    fields: [],
    references: [],
    referenceCandidates: [],
    instanceDefinitions: [],
    diagnostics: [],
    acceptedExtensionDefinitions: [],
    extensionDefinitions: [],
  };
  return withCommands({
    ...initialState(),
    workspace: { name: 'Demo', dirty: false, files: [], issues: [] },
    native: true,
    capabilities: {
      nativeExecution: true,
      toolError: null,
      appearance: 'dark',
      language: 'zh-CN',
      updateChannel: 'stable',
      autoReopenLastProject: true,
      recentProjects: [],
      ruleCoverage: [],
    },
    projection,
    stages: stageDefaults,
    unapplied: false,
    actionReason: () => '',
    applicationWarnings: [],
    applicationRecoveryFiles: [],
    ...overrides,
  });
}

function makeRect({ left, top, width, height }) {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON() {
      return this;
    },
  };
}

function makeDiagModulesController() {
  const modules = ['Dcm', 'PduR', 'CanTp', 'CanIf', 'Can'].map((name) => ({
    objectId: `mod-${name.toLowerCase()}`,
    parentId: null,
    sourceId: 's1',
    path: `/Config/${name}`,
    shortName: name,
    kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
    definitionId: `/AUTOSAR/EcucDefs/${name}`,
    writable: true,
    reason: null,
  }));
  return makeController({
    projection: {
      ...makeController().projection,
      objects: modules,
    },
  });
}

describe('site-wide 3+1 stage-width token hierarchy', () => {
  const css = workbenchStyles();

  test('base.css defines the 3+1 stage-width tokens and Workspace.css defines tier classes without blanket 1220px cap', () => {
    expect(css).toContain('--stage-width-fluid: 2240px;');
    expect(css).toContain('--stage-width-wide: 1680px;');
    expect(css).toContain('--stage-width-reading: 1040px;');
    expect(css).toContain('--stage-width-form: 720px;');

    expect(css).toMatch(
      /\.stage-fluid\s*\{[^}]*max-width:\s*var\(--stage-width-fluid\);[^}]*padding:\s*clamp\(16px,\s*1\.5vw,\s*26px\)\s*clamp\(20px,\s*2\.2vw,\s*36px\);/s,
    );
    expect(css).toMatch(
      /\.stage-wide\s*\{[^}]*max-width:\s*var\(--stage-width-wide\);[^}]*padding:\s*20px\s*clamp\(20px,\s*2vw,\s*32px\);/s,
    );
    expect(css).toMatch(
      /\.stage-reading\s*\{[^}]*max-width:\s*var\(--stage-width-reading\);[^}]*margin-inline:\s*auto;/s,
    );
    expect(css).toMatch(/\.stage-full\s*\{[^}]*max-width:\s*none;/s);

    // Blanket 1220px cap and legacy stage-centered / testbench 1260px caps are removed.
    expect(css).not.toMatch(
      /\.document-page,\s*\.source-document,\s*\.workflow-page\s*\{[^}]*max-width:\s*1220px/s,
    );
    expect(css).not.toContain('.stage-centered');
    expect(css).not.toMatch(/\.testbench-stage\s*\{[^}]*max-width:\s*1260px/s);
    expect(css).toMatch(
      /\.configuration-document\s+\.field-description,\s*\.configuration-document\s+\.field-help\s*\{[^}]*max-width:\s*72ch;/s,
    );
  });

  const viewCases = [
    {
      name: 'ArchitectureCanvas',
      tier: 'stage-fluid',
      renderView: () =>
        render(React.createElement(ArchitectureCanvas, { controller: makeController() })),
      select: (view) => view.getByTestId('architecture-canvas'),
      extraAssert: (view) => {
        expect(view.container.querySelector('.arch-layer.arch-layer-bsw')).not.toBeNull();
      },
    },
    {
      name: 'CommunicationView',
      tier: 'stage-fluid',
      renderView: () =>
        render(React.createElement(CommunicationView, { controller: makeController() })),
      select: (view) => view.getByTestId('communication-view'),
    },
    {
      name: 'TestbenchView',
      tier: 'stage-fluid',
      renderView: () =>
        render(React.createElement(TestbenchView, { controller: makeController() })),
      select: (view) => view.getByTestId('virtual-ecu-testbench'),
    },
    {
      name: 'DiagnosticsView',
      tier: 'stage-wide',
      renderView: () =>
        render(React.createElement(DiagnosticsView, { controller: makeController() })),
      select: (view) => view.getByTestId('diagnostics-view'),
    },
    {
      name: 'SchedulingView',
      tier: 'stage-wide',
      renderView: () =>
        render(React.createElement(SchedulingView, { controller: makeController() })),
      select: (view) => view.getByTestId('scheduling-view'),
    },
    {
      name: 'IntegrationPanel',
      tier: 'stage-wide',
      renderView: () =>
        render(React.createElement(IntegrationPanel, { controller: makeController() })),
      select: (view) => view.container.querySelector('.integration-view'),
    },
    {
      name: 'IntegrationDelivery',
      tier: 'stage-wide',
      renderView: () =>
        render(
          React.createElement(IntegrationDelivery, { controller: makeController(), active: true }),
        ),
      select: (view) => view.getByTestId('ecu-delivery'),
    },
    {
      name: 'SourceEntry (welcome)',
      tier: 'stage-reading',
      renderView: () =>
        render(
          React.createElement(SourceEntry, {
            controller: makeController({ workspace: null }),
            logo: 'logo.svg',
          }),
        ),
      select: (view) => view.container.querySelector('.welcome-center'),
    },
    {
      name: 'SourceEntry (in-tab)',
      tier: 'stage-reading',
      renderView: () =>
        render(
          React.createElement(SourceEntry, { controller: makeController(), logo: 'logo.svg' }),
        ),
      select: (view) => view.container.querySelector('.start-page'),
    },
    {
      name: 'SettingsPage',
      tier: 'stage-reading',
      renderView: () =>
        render(
          React.createElement(SettingsPage, {
            controller: makeController({ settingsOpen: true }),
          }),
        ),
      select: () => document.querySelector('.settings-content'),
    },
    {
      name: 'ConfigurationDocument',
      tier: 'stage-full',
      renderView: () =>
        render(React.createElement(ConfigurationDocument, { controller: makeController() })),
      select: (view) => view.container.querySelector('.configuration-document'),
    },
  ];

  test.each(viewCases)('$name mounts with .$tier', ({ tier, renderView, select, extraAssert }) => {
    previewLanguage('zh-CN');
    const view = renderView();
    const target = select(view);
    expect(target?.classList.contains(tier)).toBe(true);
    extraAssert?.(view);
  });
});

describe('ArchitectureCanvas wide-screen fluid layout invariants', () => {
  const css = workbenchStyles();

  test('uses container queries, rebalanced 4-column BSW proportions, 2-line metric clamp, and non-clipping vertical guard', () => {
    expect(css).toMatch(
      /\.arch-stage\s*\{[^}]*min-height:\s*100%;[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*container-type:\s*inline-size;[^}]*container-name:\s*arch-stage;/s,
    );
    // Must never lock .arch-stage to height: 100% + overflow: hidden (clips small viewports).
    expect(css).not.toMatch(/\.arch-stage\s*\{[^}]*overflow:\s*hidden;/s);

    // min-height: min-content lets tall diagrams (>1040px) expand without clipping SVG connectors
    // while max-height: 1040px still caps extra flex stretch on tall viewports.
    expect(css).toMatch(
      /\.arch-canvas-wrap\s*\{[^}]*flex:\s*1\s+1\s+auto;[^}]*min-height:\s*min-content;[^}]*max-height:\s*1040px;/s,
    );
    expect(css).toMatch(/\.arch-layer-bsw\s*\{[^}]*flex:\s*1\s+1\s+auto;/s);
    expect(css).toMatch(
      /\.bsw-grid\s*\{[^}]*grid-template-columns:\s*1\.05fr\s+0\.88fr\s+2\.55fr\s+0\.92fr;[^}]*height:\s*100%;[^}]*align-items:\s*stretch;/s,
    );
    expect(css).toMatch(
      /\.mod-metric\s*\{[^}]*-webkit-line-clamp:\s*2;[^}]*white-space:\s*normal;/s,
    );

    // 3-step container scale table
    expect(css).toMatch(
      /@media\s*\(min-height:\s*840px\)\s*\{\s*@container\s+arch-stage\s*\(min-width:\s*1360px\)/s,
    );
    expect(css).toMatch(
      /@media\s*\(min-height:\s*1040px\)\s*\{\s*@container\s+arch-stage\s*\(min-width:\s*1800px\)/s,
    );
    expect(css).toMatch(/@container\s+arch-stage\s*\(max-width:\s*1040px\)/s);
  });

  test('recomputes SVG connector path coordinates on ResizeObserver and window resize', () => {
    const callbacks = [];
    const origRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(cb) {
        this.cb = cb;
      }
      observe() {
        callbacks.push(this.cb);
      }
      disconnect() {}
    };

    try {
      const view = render(
        React.createElement(ArchitectureCanvas, { controller: makeDiagModulesController() }),
      );
      const wrap = view.getByTestId('arch-canvas-wrap');
      const cards = Object.fromEntries(
        ['Dcm', 'PduR', 'CanTp', 'LSduR', 'CanIf', 'Can', 'VHOST'].map((id) => [
          id,
          wrap.querySelector(`.mod-card[data-mod="${id}"]`),
        ]),
      );

      let layout = {
        wrap: makeRect({ left: 100, top: 50, width: 1200, height: 800 }),
        Dcm: makeRect({ left: 600, top: 200, width: 160, height: 60 }),
        PduR: makeRect({ left: 450, top: 320, width: 140, height: 60 }),
        CanTp: makeRect({ left: 610, top: 320, width: 180, height: 60 }),
        LSduR: makeRect({ left: 810, top: 320, width: 160, height: 60 }),
        CanIf: makeRect({ left: 450, top: 440, width: 200, height: 60 }),
        Can: makeRect({ left: 450, top: 560, width: 400, height: 48 }),
        VHOST: makeRect({ left: 200, top: 700, width: 900, height: 50 }),
      };

      wrap.getBoundingClientRect = () => layout.wrap;
      Object.defineProperty(wrap, 'scrollWidth', {
        configurable: true,
        get: () => layout.wrap.width,
      });
      Object.defineProperty(wrap, 'scrollHeight', {
        configurable: true,
        get: () => layout.wrap.height,
      });
      for (const [id, el] of Object.entries(cards)) {
        el.getBoundingClientRect = () => layout[id];
      }

      // Hover CanTp to render DoCAN path connectors (Dcm -> PduR -> CanTp -> LSduR -> CanIf -> Can -> VHOST)
      fireEvent.mouseEnter(cards.CanTp);

      const svg = wrap.querySelector('.arch-svg-overlay');
      const readPaths = () =>
        [...svg.querySelectorAll('path')].map((node) => node.getAttribute('d'));

      expect(svg.getAttribute('viewBox')).toBe('0 0 1200 800');
      const pathsA = readPaths();
      expect(pathsA).toHaveLength(6);
      // Horizontal PduR -> CanTp edge in layout A: right of PduR (590-100=490) to left of CanTp (610-100=510), y=350-50=300
      expect(pathsA).toContain('M 490.0 300.0 L 510.0 300.0');

      // Resize container & cards (e.g. 2K expansion) and trigger ResizeObserver callback
      layout = {
        wrap: makeRect({ left: 100, top: 50, width: 1900, height: 960 }),
        Dcm: makeRect({ left: 900, top: 240, width: 220, height: 80 }),
        PduR: makeRect({ left: 700, top: 400, width: 200, height: 80 }),
        CanTp: makeRect({ left: 920, top: 400, width: 240, height: 80 }),
        LSduR: makeRect({ left: 1180, top: 400, width: 200, height: 80 }),
        CanIf: makeRect({ left: 700, top: 560, width: 280, height: 80 }),
        Can: makeRect({ left: 700, top: 720, width: 640, height: 54 }),
        VHOST: makeRect({ left: 220, top: 880, width: 1500, height: 56 }),
      };
      act(() => {
        for (const cb of callbacks) cb([], {});
      });

      expect(svg.getAttribute('viewBox')).toBe('0 0 1900 960');
      const pathsB = readPaths();
      expect(pathsB).not.toEqual(pathsA);
      // Horizontal PduR -> CanTp edge in layout B: right of PduR (900-100=800) to left of CanTp (920-100=820), y=440-50=390
      expect(pathsB).toContain('M 800.0 390.0 L 820.0 390.0');

      // Update again and verify window resize listener also recomputes paths
      layout = {
        ...layout,
        wrap: makeRect({ left: 100, top: 50, width: 1500, height: 900 }),
        PduR: makeRect({ left: 560, top: 380, width: 160, height: 70 }),
        CanTp: makeRect({ left: 740, top: 380, width: 200, height: 70 }),
      };
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });

      expect(svg.getAttribute('viewBox')).toBe('0 0 1500 900');
      expect(readPaths()).toContain('M 620.0 365.0 L 640.0 365.0');
    } finally {
      globalThis.ResizeObserver = origRO;
    }
  });

  test('covers full rendered content height (> 1040px) without clipping tall-diagram SVG connectors', () => {
    const view = render(
      React.createElement(ArchitectureCanvas, { controller: makeDiagModulesController() }),
    );
    const wrap = view.getByTestId('arch-canvas-wrap');
    const cards = Object.fromEntries(
      ['Dcm', 'PduR', 'CanTp', 'LSduR', 'CanIf', 'Can', 'VHOST'].map((id) => [
        id,
        wrap.querySelector(`.mod-card[data-mod="${id}"]`),
      ]),
    );

    // Simulate a tall diagram (>1040px content height) including scrollHeight exceeding rect.height
    const tallLayout = {
      wrap: makeRect({ left: 0, top: 0, width: 1600, height: 1040 }),
      Dcm: makeRect({ left: 700, top: 620, width: 200, height: 70 }),
      PduR: makeRect({ left: 500, top: 760, width: 180, height: 70 }),
      CanTp: makeRect({ left: 700, top: 760, width: 220, height: 70 }),
      LSduR: makeRect({ left: 940, top: 760, width: 180, height: 70 }),
      CanIf: makeRect({ left: 500, top: 920, width: 240, height: 70 }),
      Can: makeRect({ left: 500, top: 1080, width: 520, height: 50 }),
      VHOST: makeRect({ left: 160, top: 1260, width: 1320, height: 56 }),
    };

    wrap.getBoundingClientRect = () => tallLayout.wrap;
    Object.defineProperty(wrap, 'scrollWidth', { configurable: true, value: 1600 });
    Object.defineProperty(wrap, 'scrollHeight', { configurable: true, value: 1360 });
    for (const [id, el] of Object.entries(cards)) {
      el.getBoundingClientRect = () => tallLayout[id];
    }

    fireEvent.mouseEnter(cards.CanTp);

    const svg = wrap.querySelector('.arch-svg-overlay');
    expect(svg.getAttribute('viewBox')).toBe('0 0 1600 1360');
    expect(svg.style.width).toBe('1600px');
    expect(svg.style.height).toBe('1360px');

    const paths = [...svg.querySelectorAll('path')].map((node) => node.getAttribute('d'));
    // Can (bottom=1130) -> VHOST (top=1260) connector must extend past 1040px intact
    expect(paths.some((d) => d.includes('1130.0') && d.includes('1260.0'))).toBe(true);
  });
});
