// @vitest-environment jsdom
import React from 'react';
import { cleanup, render } from '@testing-library/react';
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

  test('views mount with their assigned 3+1 stage-width tier classes', () => {
    previewLanguage('zh-CN');
    const c = makeController();

    // Tier A: .stage-fluid
    const arch = render(React.createElement(ArchitectureCanvas, { controller: c }));
    expect(arch.getByTestId('architecture-canvas').classList.contains('stage-fluid')).toBe(true);
    expect(arch.container.querySelector('.arch-layer.arch-layer-bsw')).not.toBeNull();
    cleanup();

    const comm = render(React.createElement(CommunicationView, { controller: c }));
    expect(comm.getByTestId('communication-view').classList.contains('stage-fluid')).toBe(true);
    cleanup();

    const tb = render(React.createElement(TestbenchView, { controller: c }));
    expect(tb.getByTestId('virtual-ecu-testbench').classList.contains('stage-fluid')).toBe(true);
    cleanup();

    // Tier B: .stage-wide
    const diag = render(React.createElement(DiagnosticsView, { controller: c }));
    expect(diag.getByTestId('diagnostics-view').classList.contains('stage-wide')).toBe(true);
    cleanup();

    const sched = render(React.createElement(SchedulingView, { controller: c }));
    expect(sched.getByTestId('scheduling-view').classList.contains('stage-wide')).toBe(true);
    cleanup();

    const integ = render(React.createElement(IntegrationPanel, { controller: c }));
    expect(
      integ.container.querySelector('.integration-view')?.classList.contains('stage-wide'),
    ).toBe(true);
    cleanup();

    const deliv = render(React.createElement(IntegrationDelivery, { controller: c, active: true }));
    expect(deliv.getByTestId('ecu-delivery').classList.contains('stage-wide')).toBe(true);
    cleanup();

    // Tier C: .stage-reading
    const welcome = render(
      React.createElement(SourceEntry, {
        controller: makeController({ workspace: null }),
        logo: 'logo.svg',
      }),
    );
    expect(
      welcome.container.querySelector('.welcome-center')?.classList.contains('stage-reading'),
    ).toBe(true);
    cleanup();

    const startTab = render(React.createElement(SourceEntry, { controller: c, logo: 'logo.svg' }));
    expect(
      startTab.container.querySelector('.start-page')?.classList.contains('stage-reading'),
    ).toBe(true);
    cleanup();

    render(
      React.createElement(SettingsPage, { controller: makeController({ settingsOpen: true }) }),
    );
    expect(document.querySelector('.settings-content')?.classList.contains('stage-reading')).toBe(
      true,
    );
    cleanup();

    // Tier D: .stage-full
    const ecuc = render(React.createElement(ConfigurationDocument, { controller: c }));
    expect(
      ecuc.container.querySelector('.configuration-document')?.classList.contains('stage-full'),
    ).toBe(true);
  });
});

describe('ArchitectureCanvas wide-screen fluid layout invariants', () => {
  const css = workbenchStyles();

  test('uses container queries, rebalanced 4-column BSW proportions, 2-line metric clamp, and vertical anti-stretch guard', () => {
    expect(css).toMatch(
      /\.arch-stage\s*\{[^}]*min-height:\s*100%;[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*container-type:\s*inline-size;[^}]*container-name:\s*arch-stage;/s,
    );
    // Must never lock .arch-stage to height: 100% + overflow: hidden (clips small viewports).
    expect(css).not.toMatch(/\.arch-stage\s*\{[^}]*overflow:\s*hidden;/s);

    expect(css).toMatch(
      /\.arch-canvas-wrap\s*\{[^}]*flex:\s*1\s+1\s+auto;[^}]*max-height:\s*1040px;/s,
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

  test('attaches ResizeObserver and window resize listener to keep SVG connectors aligned', () => {
    const observed = [];
    const origRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      observe(el) {
        observed.push(el);
      }
      disconnect() {}
    };
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    try {
      const view = render(
        React.createElement(ArchitectureCanvas, { controller: makeController() }),
      );
      expect(observed.length).toBeGreaterThanOrEqual(1);
      expect(addSpy).toHaveBeenCalledWith('resize', expect.any(Function));
      view.unmount();
      expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function));
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
      globalThis.ResizeObserver = origRO;
    }
  });
});
