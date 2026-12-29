// @vitest-environment jsdom
import React from 'react';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { generate, parse } from 'css-tree';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import App from '../src/app/App';
import { BreadcrumbBar } from '../src/app/BreadcrumbBar';
import { computeTestbenchRailStatus } from '../src/app/testbenchRailStatus';
import { previewLanguage, resources, translate } from '../src/i18n';
import { initialState } from './support/workbench-state.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
  setTitle: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: native.setTitle,
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

window.matchMedia ??= () => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
});

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

Element.prototype.scrollIntoView ??= vi.fn();

const UI_ROOT = resolve(import.meta.dirname, '..');

function parseTopLevelMediaBlocks(cssText) {
  const ast = parse(cssText, { parseCustomProperty: true });
  const blocks = [];
  for (const node of ast.children) {
    if (node.type !== 'Atrule' || node.name.toLowerCase() !== 'media' || !node.block) continue;
    const prelude = node.prelude ? generate(node.prelude).replace(/\s+/g, '').toLowerCase() : '';
    const rules = new Map();
    for (const child of node.block.children) {
      if (child.type !== 'Rule' || child.prelude?.type !== 'SelectorList' || !child.block) continue;
      const declEntries = [];
      for (const item of child.block.children) {
        if (item.type !== 'Declaration') continue;
        declEntries.push([
          item.property.toLowerCase(),
          generate(item.value).trim(),
          Boolean(item.important),
        ]);
      }
      for (const selectorNode of child.prelude.children) {
        const selector = generate(selectorNode).trim().replace(/\s+/g, ' ');
        const current = { ...(rules.get(selector) ?? {}) };
        for (const [prop, value, important] of declEntries) {
          if (current[prop]?.important && !important) continue;
          current[prop] = { value, important };
        }
        rules.set(selector, current);
      }
    }
    blocks.push({ prelude, rules });
  }
  return blocks;
}

function mergeMediaBlockRules(blocks) {
  const merged = new Map();
  for (const block of blocks) {
    for (const [selector, decls] of block.rules.entries()) {
      const current = { ...(merged.get(selector) ?? {}) };
      for (const [prop, entry] of Object.entries(decls)) {
        if (current[prop]?.important && !entry.important) continue;
        current[prop] = entry;
      }
      merged.set(selector, current);
    }
  }
  return merged;
}

function getRuleValues(rules, selector) {
  const decls = rules.get(selector);
  if (!decls) return null;
  return Object.fromEntries(Object.entries(decls).map(([prop, entry]) => [prop, entry.value]));
}

function assertExpandedRailDotMediaInvariant(cssText) {
  const blocks = parseTopLevelMediaBlocks(cssText);
  const media1250Blocks = blocks.filter((block) => block.prelude === '(max-width:1250px)');
  expect(media1250Blocks.length).toBeGreaterThan(0);

  const railCollapseBlock = media1250Blocks.find(
    (block) => getRuleValues(block.rules, '.tool-rail.is-expanded')?.width === '46px',
  );
  expect(railCollapseBlock).toBeDefined();

  const expectedCornerBadgeDecls = {
    position: 'absolute',
    top: '5px',
    right: '6px',
    'margin-left': '0',
    width: '7px',
    height: '7px',
    'box-shadow': '0 0 0 1.5px var(--well)',
  };

  const sameBlockDotDecls = getRuleValues(
    railCollapseBlock.rules,
    '.tool-rail.is-expanded .nav-rail-ecu-dot',
  );
  expect(sameBlockDotDecls).toMatchObject(expectedCornerBadgeDecls);
  expect(sameBlockDotDecls.display).not.toBe('none');
  expect(
    getRuleValues(
      railCollapseBlock.rules,
      '.tool-rail.is-expanded .nav-rail-item:hover:not([aria-pressed="true"]) .nav-rail-ecu-dot',
    ),
  ).toMatchObject({ 'box-shadow': '0 0 0 1.5px var(--hover)' });
  expect(
    getRuleValues(
      railCollapseBlock.rules,
      '.tool-rail.is-expanded .nav-rail-item[aria-pressed="true"] .nav-rail-ecu-dot',
    ),
  ).toMatchObject({ 'box-shadow': '0 0 0 1.5px var(--selection)' });

  const merged1250Rules = mergeMediaBlockRules(media1250Blocks);
  const effectiveDotDecls = getRuleValues(
    merged1250Rules,
    '.tool-rail.is-expanded .nav-rail-ecu-dot',
  );
  expect(effectiveDotDecls).toMatchObject(expectedCornerBadgeDecls);
  expect(effectiveDotDecls.display).not.toBe('none');
}

function assertNarrowBreadcrumbMediaInvariant(cssText) {
  const blocks = parseTopLevelMediaBlocks(cssText);
  const media960Blocks = blocks.filter((block) => block.prelude === '(max-width:960px)');
  expect(media960Blocks.length).toBeGreaterThan(0);

  const merged960Rules = mergeMediaBlockRules(media960Blocks);
  expect(getRuleValues(merged960Rules, '.breadcrumb-bar .autra-btn.crumb-btn')?.display).toBe(
    'none',
  );
  expect(getRuleValues(merged960Rules, '.breadcrumb-bar .crumb-sep')?.display).toBe('none');
  expect(getRuleValues(merged960Rules, '.breadcrumb-bar .crumb-active')?.display).toBe('none');
}

beforeAll(async () => {
  await Promise.all([
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/features/views/CommunicationView'),
    import('../src/features/views/DiagnosticsView'),
    import('../src/features/views/TestbenchView'),
    import('../src/features/editing/ContainerView'),
  ]);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
  previewLanguage('system');
});

function makeBaseStatusInput(overrides = {}) {
  return {
    ...initialState(),
    workspace: { name: 'BodyEcu', dirty: false },
    unapplied: false,
    testbenchSnapshot: null,
    testbenchError: null,
    stages: {
      save: { state: 'done', detail: '' },
      validate: { state: 'done', detail: '' },
      generate: { state: 'pending', detail: '' },
      build: { state: 'pending', detail: '' },
      virtual: { state: 'pending', detail: '' },
    },
    ...overrides,
  };
}

function makeTestbenchSnapshot(overrides = {}) {
  return {
    state: 'stopped',
    freshness: 'not_built',
    staleReason: null,
    externalChanges: [],
    protocolVersion: '1',
    binaryPath: null,
    sourceDirectory: null,
    buildDirectory: null,
    epochMs: 0,
    activeSession: 1,
    s3RemainingMs: null,
    activeSecurityLevel: 0,
    securityAttemptCount: 0,
    securityDelayRemainingMs: 0,
    securityLevelStates: [],
    dtcSettingEnabled: true,
    nvStoreActive: false,
    nvStoreLabel: null,
    allChannelsBusSleep: false,
    nvShutdownCommitted: false,
    catalog: null,
    channelModes: {},
    nmChannels: [],
    linChannels: [],
    linDroppedEvents: 0,
    sessionId: null,
    signals: [],
    traces: [],
    lastUds: null,
    rawLogTail: [],
    runtimeObservation: null,
    bridgeStatus: null,
    lastReplaySummary: null,
    ...overrides,
  };
}

function setupAppMocks({
  testbenchSnapshot = null,
  failStartError = null,
  language = 'zh-CN',
} = {}) {
  let opened = false;
  let currentSnapshot = testbenchSnapshot;
  const capabilities = () => ({
    fingerprint: 'fp-wave2a3',
    target: 'linux-x64-controlled-v1',
    targets: ['linux-x64-controlled-v1'],
    nativeExecution: true,
    hasWorkspace: opened,
    settingsError: null,
    executionTools: null,
    configuredExecutionTools: null,
    toolError: null,
    environmentOverrides: [],
    operation: null,
    ruleSetIdentity: { release: 'R24-11', rulesVersion: '1.0', sha256: 'abc' },
    ruleError: null,
    ruleCoverage: [],
    definitionFingerprint: 'definitions',
    appearance: 'dark',
    language,
    appVersion: '0.5.0',
    updateChannel: 'stable',
    updaterConfigured: false,
    actions: ['open', 'create', 'edit', 'save'].map((action) => ({
      action,
      available: true,
      reason: null,
    })),
    verificationMode: false,
  });
  const reply = (value) => ({
    value,
    capabilities: capabilities(),
    inputFingerprint: 'fp-wave2a3',
  });
  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return capabilities();
    if (command === 'open_demo_ecu_project') {
      opened = true;
      return reply({
        integrationCandidate: true,
        applicationInitialized: true,
        name: 'HarborDemoEcu',
        dirty: false,
        files: [],
        issues: [],
      });
    }
    if (command === 'project_projection') {
      return reply({
        workspaceEpoch: 'epoch-1',
        profile: 'singlecore-ecu-v1',
        release: 'R24-11',
        inputFingerprint: 'fp-wave2a3',
        definitionFingerprint: 'definitions',
        projectPath: '/tmp/HarborDemoEcu/HarborDemoEcu.autra',
        dirty: false,
        sources: [
          { sourceId: 'src-com', path: '/tmp/HarborDemoEcu/Ecuc_Com.arxml', readonly: false },
        ],
        objects: [
          {
            objectId: 'obj-com',
            parentId: null,
            sourceId: 'src-com',
            shortName: 'Com',
            kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
            definitionId: '/AUTOSAR/EcucDefs/Com',
            path: '/Ecuc/Com',
            writable: true,
            reason: null,
          },
        ],
        fields: [],
        references: [],
        diagnostics: [],
        validation: [],
        capabilities: [],
        referenceCandidates: [],
        instanceDefinitions: [],
        extensionDefinitions: [],
      });
    }
    if (command === 'inspect_integration') {
      return reply({
        profile: 'singlecore-ecu-v1',
        diagnostics: [],
        description: {
          sources: [],
          composition: { components: [] },
          schedule: { entities: [] },
          signals: [],
        },
      });
    }
    if (command === 'testbench_status') {
      return reply(currentSnapshot);
    }
    if (command === 'start_virtual_ecu') {
      if (failStartError) throw new Error(failStartError);
      currentSnapshot = makeTestbenchSnapshot({ state: 'running', freshness: 'fresh' });
      return reply(currentSnapshot);
    }
    if (command === 'stop_virtual_ecu') {
      currentSnapshot = makeTestbenchSnapshot({ state: 'stopped', freshness: 'fresh' });
      return reply(currentSnapshot);
    }
    if (command === 'read_project_source') {
      return reply('<AUTOSAR />');
    }
    return reply(null);
  });
  return {
    setSnapshot(next) {
      currentSnapshot = next;
    },
  };
}

describe('Wave 2A-3: topbar StagePipeline removal, ECU rail status, breadcrumb leaf dedup, single tree toggle', () => {
  test('computeTestbenchRailStatus accurately maps idle, stopped, running, stale, and fault states with formal delivery isolation', () => {
    expect(computeTestbenchRailStatus(makeBaseStatusInput())).toEqual({
      state: 'idle',
      ecuRunning: false,
      statusKey: null,
    });

    expect(
      computeTestbenchRailStatus(
        makeBaseStatusInput({
          testbenchSnapshot: makeTestbenchSnapshot({ state: 'stopped', freshness: 'not_built' }),
        }),
      ),
    ).toEqual({
      state: 'idle',
      ecuRunning: false,
      statusKey: null,
    });

    expect(
      computeTestbenchRailStatus(
        makeBaseStatusInput({
          testbenchSnapshot: makeTestbenchSnapshot({ state: 'stopped', freshness: 'fresh' }),
        }),
      ),
    ).toEqual({
      state: 'stopped',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuStopped',
    });

    expect(
      computeTestbenchRailStatus(
        makeBaseStatusInput({
          testbenchSnapshot: makeTestbenchSnapshot({ state: 'running', freshness: 'fresh' }),
        }),
      ),
    ).toEqual({
      state: 'running',
      ecuRunning: true,
      statusKey: 'shell.app.testbenchEcuRunning',
    });

    // Running ECU with unsaved or external changes degrades to stale-running
    expect(
      computeTestbenchRailStatus(
        makeBaseStatusInput({
          unapplied: true,
          testbenchSnapshot: makeTestbenchSnapshot({ state: 'running', freshness: 'fresh' }),
        }),
      ),
    ).toEqual({
      state: 'stale',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuStaleRunning',
    });

    expect(
      computeTestbenchRailStatus(
        makeBaseStatusInput({
          testbenchSnapshot: makeTestbenchSnapshot({
            state: 'running',
            freshness: 'stale',
            staleReason: 'external_changes',
            externalChanges: ['app/Main.c'],
          }),
        }),
      ),
    ).toEqual({
      state: 'stale',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuStaleRunning',
    });

    // Stopped stale build reports stale
    expect(
      computeTestbenchRailStatus(
        makeBaseStatusInput({
          testbenchSnapshot: makeTestbenchSnapshot({ state: 'stopped', freshness: 'stale' }),
        }),
      ),
    ).toEqual({
      state: 'stale',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuStale',
    });

    // Build/start failure on a stale stopped build prioritizes fault (error) over stale
    expect(
      computeTestbenchRailStatus(
        makeBaseStatusInput({
          testbenchSnapshot: makeTestbenchSnapshot({ state: 'stopped', freshness: 'stale' }),
          testbenchError: 'Compiler exited with status 1',
        }),
      ),
    ).toEqual({
      state: 'error',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuError',
    });

    // Formal delivery build/host-verify failures never pollute the Testbench rail entry
    // across empty, stale, or fresh snapshots.
    for (const [snapshot, expected] of [
      [null, { state: 'idle', ecuRunning: false, statusKey: null }],
      [
        makeTestbenchSnapshot({ state: 'stopped', freshness: 'stale' }),
        { state: 'stale', ecuRunning: false, statusKey: 'shell.app.testbenchEcuStale' },
      ],
      [
        makeTestbenchSnapshot({ state: 'stopped', freshness: 'fresh' }),
        { state: 'stopped', ecuRunning: false, statusKey: 'shell.app.testbenchEcuStopped' },
      ],
    ]) {
      expect(
        computeTestbenchRailStatus(
          makeBaseStatusInput({
            stages: {
              save: { state: 'done', detail: '' },
              validate: { state: 'done', detail: '' },
              generate: { state: 'done', detail: '' },
              build: { state: 'failed', detail: '' },
              virtual: { state: 'failed', detail: '' },
            },
            testbenchSnapshot: snapshot,
            testbenchError: null,
          }),
        ),
      ).toEqual(expected);
    }

    // Formal delivery host-verify not_applicable with fresh stopped testbench remains stopped.
    expect(
      computeTestbenchRailStatus(
        makeBaseStatusInput({
          stages: {
            save: { state: 'done', detail: '' },
            validate: { state: 'done', detail: '' },
            generate: { state: 'done', detail: '' },
            build: { state: 'done', detail: '' },
            virtual: { state: 'not_applicable', detail: '' },
          },
          testbenchSnapshot: makeTestbenchSnapshot({ state: 'stopped', freshness: 'fresh' }),
        }),
      ),
    ).toEqual({
      state: 'stopped',
      ecuRunning: false,
      statusKey: 'shell.app.testbenchEcuStopped',
    });
  });

  test('dead StagePipeline component, legacy CSS, and orphan i18n keys are completely removed', () => {
    expect(existsSync(resolve(UI_ROOT, 'src/app/StagePipeline.tsx'))).toBe(false);

    const shellCss = readFileSync(resolve(UI_ROOT, 'src/app/Shell.css'), 'utf8');
    const responsiveCss = readFileSync(resolve(UI_ROOT, 'src/app/Responsive.css'), 'utf8');
    for (const deadSelector of [
      /\.topbar-center\b/,
      /\.pipeline-bar\b/,
      /\.pipeline-segment\b/,
      /\.pipe-chevron\b/,
      /\.pipe-step\b/,
      /\.pipe-dot\b/,
      /\.pipe-count\b/,
    ]) {
      expect(shellCss).not.toMatch(deadSelector);
      expect(responsiveCss).not.toMatch(deadSelector);
    }

    // Height compression stays deferred (40px titlebar, 35px document tabs).
    const workspaceCss = readFileSync(resolve(UI_ROOT, 'src/app/Workspace.css'), 'utf8');
    expect(shellCss).toMatch(/\.menubar\s*\{[^}]*height:\s*40px;/);
    expect(workspaceCss).toMatch(/\.document-tabs\s*\{[^}]*min-height:\s*35px;/);

    const removedKeys = [
      'shell.stage.pipeline',
      'shell.stage.configure',
      'shell.stage.run',
      'shell.stage.pipelineReady',
      'shell.stage.pipelineBlocked',
      'shell.stage.pipelineStale',
      'shell.stage.pipelineUnsaved',
      'shell.stage.pipelinePending',
      'shell.stage.pipelineRunning',
      'shell.stage.pipelineEcuRunning',
      'shell.app.treeShortcut',
    ];
    for (const lang of ['zh-CN', 'en']) {
      const catalog = resources[lang].translation;
      for (const key of removedKeys) {
        expect(catalog, `${lang} should drop orphan key ${key}`).not.toHaveProperty(key);
      }
      for (const addedKey of [
        'shell.app.testbenchShortcut',
        'shell.app.testbenchEcuRunning',
        'shell.app.testbenchEcuStaleRunning',
        'shell.app.testbenchEcuStale',
        'shell.app.testbenchEcuStopped',
        'shell.app.testbenchEcuError',
      ]) {
        expect(catalog[addedKey], `${lang} missing ${addedKey}`).toBeTruthy();
      }
    }
  });

  test('Responsive.css AST strictly isolates expanded-rail ECU dot (<=1250px) and narrow breadcrumb hiding (<=960px) per @media block', () => {
    const responsiveCss = readFileSync(resolve(UI_ROOT, 'src/app/Responsive.css'), 'utf8');

    // Real Responsive.css satisfies both per-@media AST invariants.
    assertExpandedRailDotMediaInvariant(responsiveCss);
    assertNarrowBreadcrumbMediaInvariant(responsiveCss);

    // Mutation 1: moving .tool-rail.is-expanded .nav-rail-ecu-dot from @media (max-width: 1250px)
    // into @media (max-width: 960px) must fail the <=1250px block invariant.
    const dotRuleMatch = responsiveCss.match(
      /\.tool-rail\.is-expanded\s+\.nav-rail-ecu-dot\s*\{[^}]*\}/,
    );
    expect(dotRuleMatch).not.toBeNull();
    const movedDotTo960Css = responsiveCss
      .replace(dotRuleMatch[0], '')
      .replace('@media (max-width: 960px) {', `@media (max-width: 960px) {\n  ${dotRuleMatch[0]}`);
    expect(movedDotTo960Css).not.toBe(responsiveCss);
    expect(() => assertExpandedRailDotMediaInvariant(movedDotTo960Css)).toThrow();
    assertNarrowBreadcrumbMediaInvariant(movedDotTo960Css);

    // Mutation 2a: changing .breadcrumb-bar .autra-btn.crumb-btn to display: inline-flex inside
    // @media (max-width: 960px) (while .crumb-sep and .project-chip remain display: none) must fail.
    const inlineFlexCrumbBtnCss = responsiveCss.replace(
      /(\.breadcrumb-bar\s+\.crumb-sep,\s*\n\s*)\.breadcrumb-bar\s+\.autra-btn\.crumb-btn,(\s*\n\s*\.breadcrumb-bar\s+\.crumb-active\s*\{\s*\n\s*display:\s*none;\s*\n\s*\})/,
      '$1$2\n  .breadcrumb-bar .autra-btn.crumb-btn {\n    display: inline-flex;\n  }',
    );
    expect(inlineFlexCrumbBtnCss).not.toBe(responsiveCss);
    expect(() => assertNarrowBreadcrumbMediaInvariant(inlineFlexCrumbBtnCss)).toThrow();

    // Mutation 2b: changing the entire breadcrumb rule inside @media (max-width: 960px) to
    // display: inline-flex (even with .menubar.is-busy .breadcrumb-bar .project-chip { display: none; }
    // right below it in the same @media block) must fail.
    const inlineFlexAllCrumbsCss = responsiveCss.replace(
      /(\.breadcrumb-bar\s+\.crumb-sep,\s*\n\s*\.breadcrumb-bar\s+\.autra-btn\.crumb-btn,\s*\n\s*\.breadcrumb-bar\s+\.crumb-active\s*\{\s*\n\s*)display:\s*none;/,
      '$1display: inline-flex;',
    );
    expect(inlineFlexAllCrumbsCss).not.toBe(responsiveCss);
    expect(() => assertNarrowBreadcrumbMediaInvariant(inlineFlexAllCrumbsCss)).toThrow();
  });

  test('BreadcrumbBar synchronizes active document labels across all views while preserving clickable Configuration parent & object path hierarchy', () => {
    previewLanguage('zh-CN');
    const openDocument = vi.fn();
    const clearActiveObject = vi.fn();
    const selectObject = vi.fn();
    const base = {
      ...initialState(),
      memberProjectPath: '/tmp/GatewayEcu/workbench-project.json',
      workspace: { name: 'GatewayEcu', dirty: false },
      activeObjectId: null,
      projection: {
        objects: [
          {
            objectId: 'com',
            parentId: null,
            shortName: 'Com',
            kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
            path: '/Ecuc/Com',
          },
          {
            objectId: 'cfg',
            parentId: 'com',
            shortName: 'ComConfig',
            kind: 'ECUC-CONTAINER-VALUE',
            path: '/Ecuc/Com/ComConfig',
          },
          {
            objectId: 'sig',
            parentId: 'cfg',
            shortName: 'WheelSpeed',
            kind: 'ECUC-CONTAINER-VALUE',
            path: '/Ecuc/Com/ComConfig/WheelSpeed',
          },
        ],
        sources: [{ sourceId: 's1', path: '/tmp/Ecuc_Com.arxml', readonly: false }],
      },
      openDocument,
      clearActiveObject,
      selectObject,
    };

    // Every main document view renders its own live label as .crumb-active (never stuck on Architecture).
    for (const [activeDocument, expectedLabel] of [
      [{ kind: 'architecture' }, translate('shell.document.architecture')],
      [{ kind: 'communication' }, translate('shell.document.communication')],
      [{ kind: 'diagnostics' }, translate('shell.document.diagnostics')],
      [{ kind: 'scheduling' }, translate('shell.document.scheduling')],
      [{ kind: 'system-io' }, translate('shell.document.system-io')],
      [{ kind: 'testbench' }, translate('shell.document.testbench')],
      [{ kind: 'delivery' }, translate('shell.document.delivery')],
      [{ kind: 'integration' }, translate('shell.document.integration')],
      [{ kind: 'configuration' }, translate('shell.document.configuration')],
      [{ kind: 'project-entry' }, translate('shell.document.project-entry')],
      [{ kind: 'source', sourceId: 's1' }, 'Ecuc_Com.arxml'],
    ]) {
      const view = render(
        React.createElement(BreadcrumbBar, {
          controller: { ...base, activeDocument },
        }),
      );
      const nav = view.getByTestId('breadcrumb-bar');
      expect(view.getByTestId('workspace-name').textContent).toBe('GatewayEcu');
      const activeCrumb = nav.querySelector('.crumb-active');
      expect(activeCrumb).not.toBeNull();
      expect(activeCrumb.textContent).toBe(expectedLabel);
      expect(activeCrumb.getAttribute('aria-current')).toBe('location');
      expect(nav.querySelectorAll('.crumb-btn')).toHaveLength(0);
      expect(nav.querySelectorAll('.crumb-sep')).toHaveLength(1);
      view.unmount();
    }

    // Configuration with selected deep object preserves clickable Configuration parent + ancestors and aria-current="location" on leaf.
    const objView = render(
      React.createElement(BreadcrumbBar, {
        controller: {
          ...base,
          activeDocument: { kind: 'configuration' },
          activeObjectId: 'sig',
        },
      }),
    );
    const objNav = objView.getByTestId('breadcrumb-bar');
    const activeCrumb = objNav.querySelector('.crumb-active');
    expect(activeCrumb).not.toBeNull();
    expect(activeCrumb.textContent).toBe('WheelSpeed');
    expect(activeCrumb.getAttribute('aria-current')).toBe('location');
    const crumbBtns = objNav.querySelectorAll('.crumb-btn');
    expect(crumbBtns[0].textContent).toBe(translate('shell.document.configuration'));
    fireEvent.click(crumbBtns[0]);
    expect(clearActiveObject).toHaveBeenCalledOnce();
    expect(objNav.querySelector('.crumb-ellipsis')).not.toBeNull();
    fireEvent.click(objNav.querySelector('.crumb-ellipsis'));
    expect(selectObject).toHaveBeenCalledWith('cfg');
  });

  test('App renders running ECU status dot/tooltip on Testbench rail button, removes StagePipeline & duplicate left-rail tree toggle, and preserves Ctrl+B & narrow overlay', async () => {
    const initialInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
    try {
      previewLanguage('zh-CN');
      localStorage.setItem('autra.language', 'zh-CN');
      setupAppMocks({
        testbenchSnapshot: makeTestbenchSnapshot({ state: 'running', freshness: 'fresh' }),
      });

      const view = render(React.createElement(App));
      await waitFor(() => expect(view.getByTestId('welcome-demo-btn').disabled).toBe(false));
      fireEvent.click(view.getByTestId('welcome-demo-btn'));

      await waitFor(() => expect(view.getByTestId('nav-rail-testbench')).toBeTruthy());

      // 1. Topbar has zero StagePipeline and exposes single wide drag spacer.
      expect(view.queryByTestId('stage-pipeline')).toBeNull();
      expect(view.getByTestId('topbar-drag-spacer').hasAttribute('data-tauri-drag-region')).toBe(
        true,
      );

      // 2. Activity bar Testbench entry surfaces live running ECU status, tooltip, accessible label, and navigates directly.
      const tbRailBtn = view.getByTestId('nav-rail-testbench');
      await waitFor(() => expect(tbRailBtn.getAttribute('data-ecu-state')).toBe('running'));
      expect(tbRailBtn.getAttribute('data-ecu-running')).toBe('true');
      expect(tbRailBtn.getAttribute('data-tooltip-label')).toBe(
        `${translate('shell.app.testbenchShortcut')} · ${translate('shell.app.testbenchEcuRunning')}`,
      );
      expect(tbRailBtn.getAttribute('aria-label')).toBe(
        `${translate('shell.document.testbench')} · ${translate('shell.app.testbenchEcuRunning')}`,
      );
      const ecuDot = within(tbRailBtn).getByTestId('nav-rail-ecu-status');
      expect(ecuDot.className).toContain('is-running');

      // Expanding the rail keeps status accessible via visually-hidden text without dropping the dot.
      fireEvent.click(
        within(view.container.querySelector('.tool-rail')).getByRole('button', {
          name: translate('shell.app.expandRail'),
        }),
      );
      expect(tbRailBtn.getAttribute('aria-label')).toBeNull();
      expect(tbRailBtn.textContent).toContain(translate('shell.document.testbench'));
      expect(tbRailBtn.textContent).toContain(translate('shell.app.testbenchEcuRunning'));

      // Clicking Testbench rail button jumps directly to Testbench view and syncs topbar breadcrumb.
      fireEvent.click(tbRailBtn);
      await waitFor(() => expect(tbRailBtn.getAttribute('aria-pressed')).toBe('true'));
      expect(view.getByTestId('breadcrumb-bar').querySelector('.crumb-active')?.textContent).toBe(
        translate('shell.document.testbench'),
      );

      // 3. Single project-tree toggle: topbar layout-toggle-left only; zero duplicate tree toggle in .tool-rail.
      const rail = view.container.querySelector('.tool-rail');
      expect(
        within(rail).queryByRole('button', { name: translate('shell.command.tree') }),
      ).toBeNull();
      expect(view.getAllByTestId('layout-toggle-left')).toHaveLength(1);

      const leftToggle = view.getByTestId('layout-toggle-left');
      // Testbench is a domain view -> tree starts collapsed by Wave 2A-1 default.
      expect(leftToggle.getAttribute('aria-pressed')).toBe('false');

      // Ctrl+B toggles the tree open and closed via the single shared command.
      fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
      await waitFor(() => expect(leftToggle.getAttribute('aria-pressed')).toBe('true'));
      fireEvent.keyDown(window, { code: 'KeyB', ctrlKey: true });
      await waitFor(() => expect(leftToggle.getAttribute('aria-pressed')).toBe('false'));

      // Alt+1 also routes to the single shared tree command.
      fireEvent.keyDown(window, { code: 'Digit1', altKey: true });
      await waitFor(() => expect(leftToggle.getAttribute('aria-pressed')).toBe('true'));
      fireEvent.keyDown(window, { code: 'Digit1', altKey: true });
      await waitFor(() => expect(leftToggle.getAttribute('aria-pressed')).toBe('false'));

      // Narrow viewport (<= 960px) opens overlay drawer via the single toggle and closes via Escape.
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 860 });
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      await waitFor(() =>
        expect(view.container.querySelector('.workspace-frame')?.dataset.treeOverlay).toBe('true'),
      );
      fireEvent.click(leftToggle);
      await waitFor(() => expect(leftToggle.getAttribute('aria-pressed')).toBe('true'));
      expect(view.getByTestId('tree-overlay-backdrop')).toBeTruthy();

      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => expect(leftToggle.getAttribute('aria-pressed')).toBe('false'));
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: initialInnerWidth });
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
    }
  });

  test('App reflects idle, stopped, stale, and fault virtual ECU states on Testbench rail button in English locale', async () => {
    for (const [snapshot, expectedState, expectedTooltip] of [
      [null, 'idle', 'Interactive testbench Alt+5'],
      [
        makeTestbenchSnapshot({ state: 'stopped', freshness: 'fresh' }),
        'stopped',
        'Interactive testbench Alt+5 · Virtual ECU stopped (ready)',
      ],
      [
        makeTestbenchSnapshot({ state: 'stopped', freshness: 'stale' }),
        'stale',
        'Interactive testbench Alt+5 · Virtual ECU build stale (rebuild required)',
      ],
    ]) {
      previewLanguage('en');
      localStorage.setItem('autra.language', 'en');
      setupAppMocks({ testbenchSnapshot: snapshot, language: 'en' });
      const view = render(React.createElement(App));
      await waitFor(() => expect(view.getByTestId('welcome-demo-btn').disabled).toBe(false));
      fireEvent.click(view.getByTestId('welcome-demo-btn'));
      const tbBtn = await waitFor(() => view.getByTestId('nav-rail-testbench'));
      await waitFor(() => expect(tbBtn.getAttribute('data-ecu-state')).toBe(expectedState));
      expect(document.documentElement.lang).toBe('en');
      expect(tbBtn.getAttribute('data-tooltip-label')).toBe(expectedTooltip);
      if (expectedState !== 'idle') {
        const dot = within(tbBtn).getByTestId('nav-rail-ecu-status');
        expect(dot.className).toContain(`is-${expectedState}`);
      } else {
        expect(within(tbBtn).queryByTestId('nav-rail-ecu-status')).toBeNull();
      }
      cleanup();
    }

    // Real Testbench start failure surfaces English fault state on the activity bar entry.
    previewLanguage('en');
    localStorage.setItem('autra.language', 'en');
    setupAppMocks({
      testbenchSnapshot: makeTestbenchSnapshot({ state: 'stopped', freshness: 'fresh' }),
      failStartError: 'Virtual ECU process exited immediately',
      language: 'en',
    });
    const faultView = render(React.createElement(App));
    await waitFor(() => expect(faultView.getByTestId('welcome-demo-btn').disabled).toBe(false));
    fireEvent.click(faultView.getByTestId('welcome-demo-btn'));
    const tbRailBtn = await waitFor(() => faultView.getByTestId('nav-rail-testbench'));
    await waitFor(() => expect(tbRailBtn.getAttribute('data-ecu-state')).toBe('stopped'));
    expect(document.documentElement.lang).toBe('en');

    fireEvent.click(tbRailBtn);
    const startBtn = await waitFor(() => faultView.getByTestId('tb-start-btn'));
    fireEvent.click(startBtn);
    await waitFor(() => expect(tbRailBtn.getAttribute('data-ecu-state')).toBe('error'));
    const faultDot = within(tbRailBtn).getByTestId('nav-rail-ecu-status');
    expect(faultDot.className).toContain('is-error');
    expect(tbRailBtn.getAttribute('data-tooltip-label')).toBe(
      'Interactive testbench Alt+5 · Virtual ECU fault',
    );
    expect(tbRailBtn.getAttribute('aria-label')).toBe('Interactive testbench · Virtual ECU fault');
  });

  test('#1261 App keeps topbar breadcrumb, active document tab, and left rail highlight synced across tab switching and tab closing', async () => {
    previewLanguage('zh-CN');
    localStorage.setItem('autra.language', 'zh-CN');
    setupAppMocks({ language: 'zh-CN' });

    const view = render(React.createElement(App));
    await waitFor(() => expect(view.getByTestId('welcome-demo-btn').disabled).toBe(false));
    fireEvent.click(view.getByTestId('welcome-demo-btn'));
    await waitFor(() => expect(view.getByTestId('breadcrumb-bar')).toBeTruthy());

    const rail = view.container.querySelector('.tool-rail');
    const assertSynced = (expectedLabel, expectedRailBtn) => {
      expect(view.getByTestId('breadcrumb-bar').querySelector('.crumb-active')?.textContent).toBe(
        expectedLabel,
      );
      expect(
        view.container
          .querySelector('.document-tabs [role="tab"][aria-selected="true"]')
          ?.textContent?.trim(),
      ).toBe(expectedLabel);
      expect(expectedRailBtn.getAttribute('aria-pressed')).toBe('true');
    };

    const commRailBtn = within(rail).getByRole('button', {
      name: translate('shell.document.communication'),
    });
    fireEvent.click(commRailBtn);
    await waitFor(() => expect(commRailBtn.getAttribute('aria-pressed')).toBe('true'));
    assertSynced(translate('shell.document.communication'), commRailBtn);

    const diagRailBtn = within(rail).getByRole('button', {
      name: translate('shell.document.diagnostics'),
    });
    fireEvent.click(diagRailBtn);
    await waitFor(() => expect(diagRailBtn.getAttribute('aria-pressed')).toBe('true'));
    assertSynced(translate('shell.document.diagnostics'), diagRailBtn);

    // Clicking the Communication tab switches back cleanly
    fireEvent.click(view.getByRole('tab', { name: translate('shell.document.communication') }));
    await waitFor(() => expect(commRailBtn.getAttribute('aria-pressed')).toBe('true'));
    assertSynced(translate('shell.document.communication'), commRailBtn);

    // Switch back to Diagnostics, then close Diagnostics tab -> falls back to Communication
    fireEvent.click(diagRailBtn);
    await waitFor(() => expect(diagRailBtn.getAttribute('aria-pressed')).toBe('true'));
    assertSynced(translate('shell.document.diagnostics'), diagRailBtn);

    fireEvent.click(
      view.getByRole('button', {
        name: translate('shell.app.closeTab', { tab: translate('shell.document.diagnostics') }),
      }),
    );
    await waitFor(() => expect(commRailBtn.getAttribute('aria-pressed')).toBe('true'));
    assertSynced(translate('shell.document.communication'), commRailBtn);
  });
});
