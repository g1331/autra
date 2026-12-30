// @vitest-environment jsdom
import React from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { computeAccessibleName } from 'dom-accessibility-api';
import { afterEach, beforeAll, expect, test, vi } from 'vitest';
import backendCatalog from '../../core/src/messages.json';
import {
  composedMessage,
  localize,
  message,
  previewLanguage,
  resources,
  translate,
} from '../src/i18n';
import { actionResources } from '../src/i18n/actions';
import { shellResources } from '../src/i18n/shell';
import { editorResources } from '../src/i18n/editors';
import { workflowResources } from '../src/i18n/workflow';
import { controllerResources } from '../src/i18n/controller';
import { NoticeBanner } from '../src/shared/ui/Dialog';
import { TooltipProvider } from '../src/shared/ui/Tooltip';
import { headline } from '../src/shared/ui/forms';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import { createDeliveryActions } from '../src/features/delivery/deliveryActions';
import {
  renderApplicationPreview,
  renderSavePreview,
} from '../src/features/delivery/DeliveryDialogs';
import {
  renderDbcExportPreview,
  renderProjectPreview,
} from '../src/features/project/ProjectDialogs';
import { ContainerView } from '../src/features/editing/ContainerView';
import { createWorkbenchStore } from '../src/app/workbenchStore';
import { createOperationRunner } from '../src/app/operationRunner';
import { CommunicationGatewayPanel } from '../src/features/views/CommunicationGatewayPanel';
import { CanChannelRemovalDialog } from '../src/features/project/CanChannelRemovalDialog';
import { useLocale } from '../src/i18n';
import App from '../src/app/App';
import {
  STANDING_COPY_KEYS,
  findHardcodedInternalCopyInTsx,
  findInternalCopyViolations,
  findUnclassifiedStandingSlotKeys,
  findUntaggedStandingCopyInTsx,
  validateStandingCopyText,
} from './copy-guardrails.mjs';
import { mockCapabilities, mockController, mockWorkspace } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

const native = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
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

afterEach(() => {
  cleanup();
  localStorage.clear();
  previewLanguage('system');
});

const languages = ['zh-CN', 'en'];

/** Opens a menubar menu the way a keyboard user does (Radix opens on ↓). */
function openMenu(view, menu) {
  const trigger = within(view.getByRole('menubar')).getByRole('menuitem', {
    name: translate(`shell.menu.${menu}`),
  });
  act(() => trigger.focus());
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  return within(view.getByRole('menu'));
}

const catalogs = {
  ui: Object.fromEntries(languages.map((language) => [language, resources[language].translation])),
  backend: backendCatalog,
};

test('no catalog uses development modifiers, and Chinese copy says 工程 for a project', () => {
  for (const [name, catalog] of Object.entries(catalogs)) {
    for (const [key, text] of Object.entries(catalog['zh-CN'])) {
      expect(text, `${name}:${key}`).not.toMatch(/真实|后台|后端|项目/);
    }
    for (const [key, text] of Object.entries(catalog.en)) {
      expect(text, `${name}:${key}`).not.toMatch(/\bbackend\b/i);
    }
  }
});

test('interface copy never names internal identifiers such as objectId, batch keys or IPC', () => {
  for (const language of languages) {
    for (const [key, text] of Object.entries(catalogs.ui[language])) {
      expect(text, key).not.toMatch(/objectId|changeId|批次键|batch key|\bIPC\b|\bDTO\b/i);
    }
  }
});

test('Layer 1 guardrail: zero internal governance, license, repo, milestone, or seam copy in UI & shared catalogs', () => {
  const failures = [];
  for (const language of languages) {
    for (const [key, text] of Object.entries(catalogs.ui[language])) {
      const hits = findInternalCopyViolations(text, key);
      if (hits.length > 0) {
        failures.push(`${language} / ${key}: [${hits.join(', ')}] -> ${text}`);
      }
    }
  }
  expect(failures).toEqual([]);
});

test('Layer 1 guardrail self-tests: allows Cortex-M4/target hardware and relative/absolute seam paths while rejecting forbidden internal copy & hardcoded TSX jargon', () => {
  // Positive counterexamples that MUST PASS
  expect(findInternalCopyViolations('Cortex-M4 hardware target setup')).toEqual([]);
  expect(findInternalCopyViolations('Verify timing on target hardware.')).toEqual([]);
  expect(findInternalCopyViolations('Check ./seam/Can.h before compiling')).toEqual([]);
  expect(findInternalCopyViolations('Check ../external-seam/Platform_Types.h')).toEqual([]);
  expect(findInternalCopyViolations('Check /opt/vendor/integration-seam/sdk headers')).toEqual([]);
  expect(findInternalCopyViolations('Inspect C:\\vendor\\seam_sdk\\Can.h')).toEqual([]);
  expect(findInternalCopyViolations('仅检查目录、头文件和编译，未在实机运行')).toEqual([]);

  // Negative counterexamples that MUST FAIL
  for (const sample of [
    'Apache-2.0 stack isolation',
    'Apache\u20112.0 stack isolation',
    'Apache License 2.0 compliance',
    '不写入工程仓库',
    '排除主机胶水代码',
    'Config-Only CMake seam compiled cleanly',
    '留待 M5 实物板卡取证',
    'Deferred to M5 hardware verification',
    '运行编译冒烟',
  ]) {
    expect(
      findInternalCopyViolations(sample).length,
      `expected rejection for: ${sample}`,
    ).toBeGreaterThan(0);
  }

  // TSX AST static scan self-tests: positive (code/logs/classes/paths/arrow fns) & negative (JSX text, static expressions, single/double/braced visible attrs)
  expect(
    findHardcodedInternalCopyInTsx(
      `import './sdk-seam.css';
       // seam internal implementation note
       const okCompare = (a: number) => a > 0 && a < 10 ? console.error('seam build log') : null;
       export const Ok = ({ t }: { t: (k: string) => string }) => (
         <div
           className="sdk-seam-body"
           data-testid="delivery-external-sdk-seam"
           onClick={() => { if (1 > 0 && 1 < 2) console.error('seam'); }}
         >
           ./seam/Can.h
           <span>{t('shell.delivery.externalSdkSeam')}</span>
         </div>
       );`,
    ),
  ).toEqual([]);
  expect(
    findHardcodedInternalCopyInTsx(`export const BadText = () => <p>排除主机胶水逻辑</p>;`).length,
  ).toBeGreaterThan(0);
  expect(
    findHardcodedInternalCopyInTsx(`export const BadExpr = () => <p>{'主机胶水'}</p>;`).length,
  ).toBeGreaterThan(0);
  expect(
    findHardcodedInternalCopyInTsx('export const BadTemplate = () => <p>{`排除主机胶水`}</p>;')
      .length,
  ).toBeGreaterThan(0);
  expect(
    findHardcodedInternalCopyInTsx(
      `export const BadCond = ({ flag }: { flag: boolean }) => <p>{flag ? '主机胶水' : 'ok'}</p>;`,
    ).length,
  ).toBeGreaterThan(0);
  expect(
    findHardcodedInternalCopyInTsx(
      `export const BadAttr = () => <span title="Apache-2.0 闭源商业">ok</span>;`,
    ).length,
  ).toBeGreaterThan(0);
  expect(
    findHardcodedInternalCopyInTsx(
      `export const BadSingleQuoteAttr = () => <span aria-label='Apache-2.0'>ok</span>;`,
    ).length,
  ).toBeGreaterThan(0);
  expect(
    findHardcodedInternalCopyInTsx(
      `export const BadBracedAttr = () => <span title={'Apache-2.0'}>ok</span>;`,
    ).length,
  ).toBeGreaterThan(0);
  expect(
    findHardcodedInternalCopyInTsx(
      `export const BadNestedJsxAttr = () => <div content={<span>闭源商业 SDK</span>} />;`,
    ).length,
  ).toBeGreaterThan(0);

  // Full TSX scan across ui/src/**/*.tsx
  const tsxFiles = readdirSync('src', { recursive: true }).filter((file) => /\.tsx$/u.test(file));
  const tsxViolations = [];
  for (const file of tsxFiles) {
    const hits = findHardcodedInternalCopyInTsx(readFileSync(`src/${file}`, 'utf8'));
    for (const hit of hits) {
      tsxViolations.push(
        `src/${file} (${hit.context}): [${hit.hits.join(', ')}] -> ${hit.snippet}`,
      );
    }
  }
  expect(tsxViolations).toEqual([]);
});

test('Layer 2 guardrail: standing explanatory keys satisfy <=28 zh / <=110 en code points, <=1 sentence, and exhaustive slot classification', () => {
  const frontendKeySet = new Set([
    ...Object.keys(actionResources['zh-CN']),
    ...Object.keys(shellResources['zh-CN']),
    ...Object.keys(editorResources['zh-CN']),
    ...Object.keys(workflowResources['zh-CN']),
    ...Object.keys(controllerResources['zh-CN']),
  ]);

  // Every standing-slot key must be explicitly classified
  expect(findUnclassifiedStandingSlotKeys([...frontendKeySet])).toEqual([]);

  const failures = [];
  for (const key of STANDING_COPY_KEYS) {
    for (const language of languages) {
      const text = catalogs.ui[language][key];
      if (typeof text !== 'string') {
        failures.push(`${language} / ${key}: missing from catalog`);
        continue;
      }
      for (const err of validateStandingCopyText(language, text)) {
        failures.push(`${language} / ${key}: ${err}`);
      }
    }
  }
  expect(failures).toEqual([]);
});

test('Layer 2 guardrail self-tests: rejects 29-char zh, 111-char en, multi-sentence copy, and unclassified slot keys', () => {
  expect(validateStandingCopyText('zh-CN', '一'.repeat(28))).toEqual([]);
  expect(validateStandingCopyText('zh-CN', '一'.repeat(29)).length).toBeGreaterThan(0);
  expect(validateStandingCopyText('en', 'a'.repeat(110))).toEqual([]);
  expect(validateStandingCopyText('en', 'a'.repeat(111)).length).toBeGreaterThan(0);

  expect(validateStandingCopyText('zh-CN', '第一句。第二句').length).toBeGreaterThan(0);
  expect(validateStandingCopyText('zh-CN', '前半句；后半句').length).toBeGreaterThan(0);
  expect(validateStandingCopyText('en', 'First sentence. Second sentence.').length).toBeGreaterThan(
    0,
  );
  expect(validateStandingCopyText('en', 'First clause; second clause.').length).toBeGreaterThan(0);

  expect(
    findUnclassifiedStandingSlotKeys([
      'editor.fake.newStandingSubtitle',
      'editor.demo.newStandingHint',
      'shell.demo.extraHelp',
    ]),
  ).toEqual([
    'editor.demo.newStandingHint',
    'editor.fake.newStandingSubtitle',
    'shell.demo.extraHelp',
  ]);
});

test('Gate G6 static TSX AST check: SourceEntry tags every standing copy node and rejects untagged negative samples (#1281)', () => {
  const sourceEntryCode = readFileSync('src/features/project/SourceEntry.tsx', 'utf8');
  expect(findUntaggedStandingCopyInTsx(sourceEntryCode, 'SourceEntry.tsx')).toEqual([]);

  // Minimal negative sample: missing data-copy-role="standing" and data-copy-key
  const syntheticUntagged = `
    export function Sample({ t }: { t: (k: string) => string }) {
      return (
        <header>
          <h1>{t('editor.source.heading')}</h1>
          <p>{t('editor.source.retained')}</p>
        </header>
      );
    }
  `;
  expect(findUntaggedStandingCopyInTsx(syntheticUntagged, 'Sample.tsx')).toEqual([
    expect.objectContaining({
      key: 'editor.source.retained',
      tag: 'p',
      missing: ['data-copy-role="standing"', 'data-copy-key="editor.source.retained"'],
    }),
  ]);

  // Real-source mutation negative sample: stripping data-copy-role="standing" from L942 retained note MUST fail
  const strippedRetained = sourceEntryCode.replace(
    'data-copy-role="standing" data-copy-key="editor.source.retained"',
    'data-copy-key="editor.source.retained"',
  );
  expect(strippedRetained).not.toBe(sourceEntryCode);
  expect(findUntaggedStandingCopyInTsx(strippedRetained, 'SourceEntry.tsx')).toEqual([
    expect.objectContaining({
      key: 'editor.source.retained',
      missing: ['data-copy-role="standing"'],
    }),
  ]);

  // Real-source mutation negative sample: stripping subtitleRole="standing" from welcome hero PageHeader MUST fail
  const strippedSubtitleRole = sourceEntryCode.replace('subtitleRole="standing"', '');
  expect(strippedSubtitleRole).not.toBe(sourceEntryCode);
  expect(findUntaggedStandingCopyInTsx(strippedSubtitleRole, 'SourceEntry.tsx')).toEqual([
    expect.objectContaining({
      key: 'editor.source.subtitle',
      tag: 'PageHeader',
      missing: ['subtitleRole="standing"'],
    }),
  ]);
});

// Stage, tab and owner names and dialog titles name things; they may share a word with a command.
const nouns =
  /^(shell\.(stage|owner)\.|editor\.tools\.tab\.|backend\.operation\.|shell\.settings\.title$|workflow\.handoff\.title$|editor\.common\.select$)/;

test('each action has exactly one label key, and no other key relabels it', () => {
  for (const language of languages) {
    const labels = new Map();
    for (const [key, text] of Object.entries(actionResources[language])) {
      if (!key.startsWith('action.')) continue;
      const word = text.replace(/…$/, '');
      expect(labels.get(word), `${language}:${key} repeats ${labels.get(word)}`).toBeUndefined();
      labels.set(word, key);
    }
    for (const [key, text] of Object.entries(catalogs.ui[language])) {
      if (/^(action|activity)\./.test(key) || key.startsWith('shell.ipc.') || nouns.test(key))
        continue;
      expect(labels.get(text.replace(/…$/, '')), `${language}:${key} duplicates an action`).toBe(
        undefined,
      );
    }
  }
});

test('every operation is named by an activity key, so busy and failure text stays grammatical', () => {
  const sources = readdirSync('src', { recursive: true })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => readFileSync(`src/${file}`, 'utf8'))
    .join('\n');
  const named = [
    ...sources.matchAll(/kind: '\w+', label: message\('([^']+)'\)/g),
    ...sources.matchAll(/(?:setBusy|guardContext|replaceProject)\(\s*message\('([^']+)'\)/g),
  ].map((match) => match[1]);
  expect(named.length).toBeGreaterThan(20);
  for (const key of named) expect(key).toMatch(/^activity\./);
  for (const [key, text] of Object.entries(actionResources.en))
    if (key.startsWith('activity.')) expect(text, key).toMatch(/^[A-Z][a-z]*ing\b/);

  previewLanguage('en');
  const label = message('activity.previewSave');
  expect(localize(composedMessage('controller.operation.busy', { label }))).toBe(
    'Previewing the save…',
  );
  expect(localize(composedMessage('controller.operation.failed', { label, error: 'denied' }))).toBe(
    'Previewing the save failed: denied',
  );
  previewLanguage('zh-CN');
  expect(localize(composedMessage('controller.operation.failed', { label, error: '拒绝' }))).toBe(
    '预览保存失败：拒绝',
  );
});

test('error codes and change identifiers stay in the copyable detail, not the sentence', () => {
  previewLanguage('zh-CN');
  const stale = message('backend.workbench.stale_delivery');
  const view = render(
    React.createElement(NoticeBanner, {
      notice: {
        tone: 'error',
        text: composedMessage('controller.operation.failed', {
          label: message('activity.build'),
          error: stale,
        }),
        detail: stale,
      },
    }),
  );
  const alert = view.getByRole('alert');
  expect(alert.querySelector('.notice-body > span').textContent).toBe(
    '构建失败：工程、规则、工具或目标已变化，本次操作未生效',
  );
  expect(alert.querySelector('.notice-details pre').textContent).toContain('STALE_DELIVERY');
  expect(within(alert).getByRole('button', { name: translate('action.copyDetails') })).toBeTruthy();

  const cause = message('backend.arxml.changes.ambiguous_instance_path_cannot_rename');
  const reply = [
    message('backend.arxml.changes.object_change_context', {
      change_id: 'create-1',
      object_id: 'object-7',
    }),
    cause,
  ];
  expect(localize(headline(reply))).toBe(localize(cause));
});

async function openWorkbench(language) {
  localStorage.setItem('autra.language', language);
  previewLanguage(language);
  let opened = false;
  const capabilities = () => ({
    fingerprint: 'input',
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
    ruleSetIdentity: null,
    ruleError: null,
    ruleCoverage: [],
    definitionFingerprint: 'definitions',
    appearance: 'light',
    language,
    actions: ['open', 'create', 'edit', 'save'].map((action) => ({
      action,
      available: true,
      reason: null,
    })),
    verificationMode: false,
  });
  const reply = (value) => ({ value, capabilities: capabilities(), inputFingerprint: 'input' });
  native.open.mockResolvedValue(['/inputs/application.arxml']);
  native.invoke.mockImplementation(async (command) => {
    if (command === 'workbench_capabilities') return capabilities();
    if (command === 'open_project') {
      opened = true;
      return reply({
        integrationCandidate: true,
        name: 'Echo',
        dirty: false,
        files: [],
        issues: [],
      });
    }
    if (command === 'project_projection')
      return reply({
        workspaceEpoch: 'epoch',
        profile: 'unrecognized',
        release: 'R24-11',
        inputFingerprint: 'input',
        definitionFingerprint: 'definitions',
        projectPath: null,
        dirty: false,
        sources: [],
        objects: [],
        fields: [],
        references: [],
        diagnostics: [],
        validation: [],
        capabilities: [],
        referenceCandidates: [],
        instanceDefinitions: [],
        extensionDefinitions: [],
      });
    if (command === 'inspect_integration')
      return reply({
        profile: 'singlecore-ecu-v1',
        diagnostics: [],
        description: {
          sources: [],
          composition: { components: [{ component: '/App/Echo', instance: '/App/Comp/Echo' }] },
          schedule: { entities: [{ application: true, periodMs: 10 }] },
          signals: [
            { port: '/App/Echo/RxValue', canId: 0x320, receive: true, dlc: 4 },
            { port: '/App/Echo/TxValue', canId: 0x321, receive: false, dlc: 4 },
          ],
        },
      });
    return reply(null);
  });
  const view = render(React.createElement(App));
  const importButton = await view.findByRole('button', { name: translate('action.importArxml') });
  return { view, importButton };
}

beforeAll(async () => {
  await Promise.all([
    import('../src/app/CommandPalette'),
    import('../src/features/settings/SettingsPage'),
    import('../src/features/views/ArchitectureCanvas'),
    import('../src/features/editing/ContainerView'),
    import('../src/features/editing/IntegrationPanel'),
  ]);
});

/** Visible label text of a form control: its <label> text without nested controls. */
function visibleLabel(control) {
  const label = control.closest('label');
  if (!label) return null;
  const copy = label.cloneNode(true);
  copy.querySelectorAll('input, select, textarea, button, option').forEach((node) => node.remove());
  return copy.textContent.replace(/\s+/g, ' ').trim() || null;
}

function expectLabelsMatchNames(container, where) {
  for (const button of container.querySelectorAll('button:not([role="combobox"])')) {
    const visible = button.textContent.replace(/\s+/g, ' ').trim();
    const name = button.getAttribute('aria-label');
    if (visible && name) expect(name, `${where}: button "${visible}"`).toBe(visible);
  }
  for (const control of container.querySelectorAll(
    'input, select, textarea, button[role="combobox"]',
  )) {
    const visible = visibleLabel(control);
    if (visible)
      expect(computeAccessibleName(control), `${where}: field "${visible}"`).toBe(visible);
  }
}

async function importWorkbench(language) {
  const { view, importButton } = await openWorkbench(language);
  expectLabelsMatchNames(view.container, 'new project');
  fireEvent.click(importButton);
  expectLabelsMatchNames(view.container, 'import');
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: translate('action.chooseArxml') }));
  });
  await act(async () => {
    fireEvent.click(view.getByRole('button', { name: translate('action.import') }));
  });
  await waitFor(() => expect(view.getByTestId('breadcrumb-bar')).toBeTruthy());
  return view;
}

test.each(languages)(
  '%s: menus, toolbar and palette share one label per action',
  async (language) => {
    const view = await importWorkbench(language);
    expect(view.queryByTestId('stage-pipeline')).toBeNull();
    expect(view.container.querySelector('.statusbar .statusbar-validation')?.textContent).toContain(
      translate('shell.stage.validate'),
    );

    // Clean state keeps Validate in statusbar & Tools menu and hides static Save/Preview buttons
    // from context-toolbar until unsaved edits or drafts appear.
    const toolbar = within(view.container.querySelector('.context-toolbar')).getAllByRole('button');
    const toolbarNames = toolbar.map(
      (button) => button.getAttribute('aria-label') || button.textContent,
    );
    expect(toolbarNames).not.toContain(translate('action.validate'));
    expect(toolbarNames).not.toContain(translate('action.save'));
    expect(toolbarNames).not.toContain(translate('action.previewSave'));
    const menuItems = [];
    for (const menu of ['file', 'edit', 'view', 'tools', 'help']) {
      menuItems.push(
        ...openMenu(view, menu)
          .getAllByRole('menuitem')
          .map((item) => item.firstChild.textContent),
      );
      fireEvent.keyDown(view.getByRole('menu'), { key: 'Escape' });
    }
    for (const button of toolbar) {
      const label = button.getAttribute('aria-label') || button.textContent;
      if (
        !button.querySelector('kbd') &&
        !button.classList.contains('toolbar-settings-btn') &&
        !button.classList.contains('drawer-toggle-btn') &&
        label
      )
        expect(menuItems).toContain(label);
    }
    for (const key of [
      'action.newProject',
      'action.importArxml',
      'action.openProject',
      'action.importHandoff',
      'action.saveAs',
      'action.closeProject',
      'action.settings',
      'action.apply',
      'action.revert',
      'action.previewSource',
      'action.preflight',
      'action.initializeApplication',
      'action.cancelOperation',
    ])
      expect(menuItems).toContain(translate(key));

    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: /Ctrl\+K/ }));
    });
    const palette = await waitFor(() => {
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog).not.toBeNull();
      return dialog;
    });
    // The palette also lists unavailable commands, so its name does not say "available".
    expect(
      within(palette).getByRole('combobox', { name: translate('shell.app.searchPlaceholder') }),
    ).toBeTruthy();
    const commands = within(palette)
      .getAllByRole('option')
      .map((option) => option.firstChild.textContent);
    expect(commands).toContain(translate('action.save'));
    expect(commands).toContain(translate('action.previewSave'));
    // Commands without a menu entry (page-only actions) still read their action label.
    const actionLabels = Object.entries(actionResources[language])
      .filter(([key]) => key.startsWith('action.'))
      .map(([, label]) => label);
    for (const command of commands) expect([...menuItems, ...actionLabels]).toContain(command);
    expectLabelsMatchNames(palette, 'palette');
    fireEvent.keyDown(palette, { key: 'Escape' });
    await waitFor(() => expect(palette.isConnected).toBe(false));
  },
);

test.each(languages)(
  '%s: settings, integration and delivery controls expose their visible labels as accessible names',
  async (language) => {
    const view = await importWorkbench(language);

    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: translate('shell.settings.title') }));
    });
    const settings = await waitFor(() => {
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog).not.toBeNull();
      return dialog;
    });
    for (const category of ['appearance', 'definitions', 'tools']) {
      fireEvent.click(
        within(settings).getByRole('tab', { name: translate(`shell.settings.${category}`) }),
      );
      expectLabelsMatchNames(settings, `settings ${category}`);
    }
    fireEvent.click(within(settings).getByRole('button', { name: translate('action.cancel') }));

    const configItem = openMenu(view, 'view').getByRole('menuitem', {
      name: translate('shell.document.configuration'),
    });
    await act(async () => {
      fireEvent.click(configItem);
    });
    // The configuration page names the profile, never shows its identifier.
    await waitFor(() =>
      expect(view.container.querySelector('.document-heading')?.textContent).toContain(
        `${translate('shell.profile.unrecognized')} · R24-11`,
      ),
    );

    const integrationItem = openMenu(view, 'view').getByRole('menuitem', {
      name: translate('shell.document.integration'),
    });
    await act(async () => {
      fireEvent.click(integrationItem);
    });
    await waitFor(() => expect(view.queryByDisplayValue('10')).not.toBeNull());
    expectLabelsMatchNames(view.container, 'standard inputs');
    // Each signal has its own grouped region with short field labels, hex CAN ID, and unit-bearing period.
    const rxCard = view.getByRole('region', { name: '/App/Echo/RxValue' });
    expect(
      within(rxCard).getByRole('textbox', {
        name: translate('shell.integration.receiveId'),
      }).value,
    ).toBe('0x320');
    const periodInput = view.getByRole('textbox', { name: translate('shell.integration.period') });
    expect(periodInput.value).toBe('10');

    // Editing a parameter enters dirty state and surfaces Save + Preview Save in context-toolbar
    // with exact accessible names matching the File menu.
    fireEvent.change(periodInput, { target: { value: '20' } });
    const dirtyToolbar = within(view.container.querySelector('.context-toolbar'));
    expect(dirtyToolbar.getByTestId('toolbar-save').getAttribute('aria-label')).toBe(
      translate('action.save'),
    );
    expect(dirtyToolbar.getByTestId('toolbar-preview-save').getAttribute('aria-label')).toBe(
      translate('action.previewSave'),
    );
    fireEvent.change(periodInput, { target: { value: '10' } });

    fireEvent.click(
      openMenu(view, 'view').getByRole('menuitem', { name: translate('shell.document.delivery') }),
    );
    expectLabelsMatchNames(view.container, 'source delivery');
    for (const key of ['shell.delivery.output', 'shell.delivery.buildDirectory'])
      expect(view.getByRole('textbox', { name: translate(key) })).toBeTruthy();
  },
);

test.each(languages)(
  '%s: Settings and Help dialogs keep operational details accessible without internal jargon',
  async (language) => {
    const view = await importWorkbench(language);

    // Settings dialog: uiZoomHelp moved to keyboard-focusable `?` trigger; zero smoke/master jargon
    await act(async () => {
      fireEvent.click(view.getByRole('button', { name: translate('shell.settings.title') }));
    });
    const settings = await waitFor(() => {
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog).not.toBeNull();
      return dialog;
    });
    const zoomHelpBtn = within(settings).getByTestId('settings-ui-zoom-help');
    expect(zoomHelpBtn.tagName).toBe('BUTTON');
    expect(zoomHelpBtn.getAttribute('aria-label')).toBe(
      translate('shell.settings.uiZoomHelpLabel'),
    );

    for (const category of ['appearance', 'definitions', 'tools', 'updates']) {
      fireEvent.click(
        within(settings).getByRole('tab', { name: translate(`shell.settings.${category}`) }),
      );
      expect(findInternalCopyViolations(settings.textContent ?? '')).toEqual([]);
    }
    fireEvent.click(within(settings).getByRole('button', { name: translate('action.cancel') }));

    // Help dialog: keeps full instructions & shortcuts, zero controlled-target / raw-byte jargon
    const helpItem = openMenu(view, 'help').getByRole('menuitem', {
      name: translate('shell.command.help'),
    });
    await act(async () => {
      helpItem.focus();
      fireEvent.click(helpItem);
    });
    const helpDialog = await waitFor(() => {
      const dialog = document.querySelector('[role="dialog"]');
      expect(dialog).not.toBeNull();
      return dialog;
    });
    expect(helpDialog.textContent).toContain('Ctrl+Shift+S');
    expect(helpDialog.textContent).toContain(translate('shell.help.instructions'));
    expect(helpDialog.textContent).not.toMatch(/受控目标|controlled target|原字节|byte for byte/i);
    expect(findInternalCopyViolations(helpDialog.textContent ?? '')).toEqual([]);
    const trigger = within(view.getByRole('menubar', { hidden: true })).getByRole('menuitem', {
      name: translate('shell.menu.help'),
      hidden: true,
    });
    fireEvent.keyDown(helpDialog, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    const item = openMenu(view, 'help').getByRole('menuitem', {
      name: translate('shell.command.help'),
    });
    act(() => item.focus());
    fireEvent.keyDown(item, { key: 'Enter' });
    const reopened = await view.findByRole('dialog');
    expect(reopened.textContent).toContain('Ctrl+Shift+S');
    fireEvent.keyDown(reopened, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  },
);

test.each(languages)(
  '%s: External SDK unified status drives top badge, icon, color, mode card, bottom result, and toast across stale-probe, direct-pass, configure/stage/build failures',
  async (language) => {
    previewLanguage(language);
    const readyProbe = {
      schema: 'autra-external-sdk-probe-v1',
      formatVersion: 1,
      sdkRoot: '/opt/vendor/s32k3-sdk',
      readyForConfigOnlyBuild: true,
      scannedEntries: 18,
      skippedSymlinks: 0,
      truncated: false,
      enabledModules: ['Platform', 'Can'],
      requiredHeaders: [
        {
          header: 'Platform_Types.h',
          module: 'Platform',
          required: true,
          found: true,
          relativePaths: ['include/Platform_Types.h'],
        },
        {
          header: 'Can.h',
          module: 'Can',
          required: true,
          found: true,
          relativePaths: ['mcal/Can/include/Can.h'],
        },
      ],
      optionalHeaders: [],
      missingRequiredHeaders: [],
      startupFiles: [],
      linkerScripts: [],
      cmakeFiles: [],
      discoveredIncludeDirs: ['include'],
      toolchains: [],
      cmakeIntegrationSnippet: 'set(AUTRA_EXTERNAL_SDK_DIR "/opt/vendor/s32k3-sdk")',
      boundaryNotice: 'Software probe only.',
    };

    const renderDelivery = (overrides) =>
      render(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(IntegrationDelivery, {
            controller: withCommands(
              mockController({
                workspace: mockWorkspace({ integrationCandidate: true }),
                capabilities: mockCapabilities({ hasWorkspace: true, deliveryMode: 'config-only' }),
                deliveryMode: 'config-only',
                externalSdkDirectory: '/opt/vendor/s32k3-sdk',
                ...overrides,
              }),
            ),
            active: true,
          }),
        ),
      );

    // 0. Unprobed baseline
    const unprobed = renderDelivery({ externalSdkProbe: null, externalSdkBuild: null });
    expect(unprobed.container.querySelector('.sdk-seam-subtitle')).toBeNull();
    expect(unprobed.getByTestId('external-sdk-unprobed-hint').textContent).toBe(
      translate('shell.delivery.externalSdkUnprobedHint'),
    );
    expect(unprobed.container.textContent).not.toMatch(/Apache|工程仓|接缝|\bseam\b/i);
    cleanup();

    // 1. Probe passed, build not run yet
    const probePassed = renderDelivery({ externalSdkProbe: readyProbe, externalSdkBuild: null });
    const probeBadge = probePassed.getByTestId('external-sdk-status-badge');
    expect(probeBadge.textContent).toBe(
      language === 'zh-CN' ? '必需头文件齐全 · 未编译' : 'Required headers found · Not compiled',
    );
    expect(probeBadge.className).toContain('is-ready');
    expect(probeBadge.getAttribute('data-sdk-icon')).toBe('check');
    cleanup();

    // 2. Old ready probe -> Can.h removed -> probe-blocked build invalidates stale ready state & details
    const probeBlocked = renderDelivery({
      externalSdkProbe: readyProbe,
      externalSdkBuild: {
        passed: false,
        sdkRoot: '/opt/vendor/s32k3-sdk',
        stage: 'probe',
        durationMs: 12,
        compiledUnits: 0,
        missingRequiredHeaders: ['Can.h'],
        summary: 'Missing required external SDK header(s): Can.h',
        log: 'Missing Can.h',
        boundaryNotice: 'Software probe only.',
      },
    });
    const blockedBadge = probeBlocked.getByTestId('external-sdk-status-badge');
    expect(blockedBadge.getAttribute('data-sdk-status')).toBe('probe-failed');
    expect(blockedBadge.getAttribute('data-sdk-icon')).toBe('alert');
    expect(blockedBadge.className).toContain('is-missing');
    expect(blockedBadge.className).not.toContain('is-ready');
    expect(blockedBadge.textContent).not.toContain(
      language === 'zh-CN' ? '必需头文件齐全' : 'Required headers found',
    );
    expect(blockedBadge.textContent).toContain(
      language === 'zh-CN' ? '未开始编译' : 'Build not started',
    );
    expect(probeBlocked.queryByTestId('external-sdk-probe-result')).toBeNull();
    expect(probeBlocked.getByTestId('external-sdk-missing-list').textContent).toContain('Can.h');
    const blockedCard = probeBlocked.getByTestId('delivery-mode-external-sdk');
    expect(blockedCard.getAttribute('data-sdk-status')).toBe('probe-failed');
    expect(blockedCard.className).toContain('is-sdk-probe-failed');
    expect(probeBlocked.getByTestId('delivery-mode-external-sdk-status').className).toContain(
      'is-status-probe-failed',
    );
    const blockedBottom = probeBlocked.getByTestId('external-sdk-build-result');
    expect(blockedBottom.querySelector('.delivery-result-bar')?.className).toContain('error');
    expect(blockedBottom.textContent).toContain(
      language === 'zh-CN' ? '未开始编译' : 'Build not started',
    );
    expect(blockedBottom.textContent).toContain('Can.h');
    expect(blockedBottom.textContent).not.toMatch(/0 个编译单元|0 units/);
    cleanup();

    // 3. Direct compile-check pass with NO prior probe enters passed state cleanly (never shows Unprobed)
    const directPassed = renderDelivery({
      externalSdkProbe: null,
      externalSdkBuild: {
        passed: true,
        sdkRoot: '/opt/vendor/s32k3-sdk',
        stage: 'passed',
        durationMs: 185,
        compiledUnits: 7,
        missingRequiredHeaders: [],
        summary:
          'Config-Only GenData CMake seam compiled 7 unit(s) cleanly against external SDK headers.',
        log: 'Build succeeded.',
        boundaryNotice: 'Software probe only.',
      },
    });
    const directBadge = directPassed.getByTestId('external-sdk-status-badge');
    expect(directBadge.getAttribute('data-sdk-status')).toBe('build-passed');
    expect(directBadge.getAttribute('data-sdk-icon')).toBe('check');
    expect(directBadge.className).toContain('is-ready');
    expect(directBadge.textContent).toBe(translate('shell.delivery.externalSdkBuildPassedStatus'));
    expect(directBadge.textContent).not.toMatch(/未探测|Unprobed/);
    expect(directPassed.queryByTestId('external-sdk-unprobed-hint')).toBeNull();
    const directCard = directPassed.getByTestId('delivery-mode-external-sdk');
    expect(directCard.getAttribute('data-sdk-status')).toBe('build-passed');
    expect(directCard.className).toContain('is-sdk-build-passed');
    expect(directPassed.getByTestId('delivery-mode-external-sdk-status').textContent).toBe(
      translate('shell.delivery.externalSdkStatusBuildPassedCard'),
    );
    const directBottom = directPassed.getByTestId('external-sdk-build-result');
    expect(directBottom.querySelector('.delivery-result-bar')?.className).toContain('success');
    expect(directBottom.textContent).not.toMatch(/\bseam\b|Config-Only GenData CMake/i);
    expect(directBottom.textContent).toContain(
      translate('shell.delivery.externalSdkBuildPassedStatus'),
    );
    expect((directBottom.textContent?.match(/185 ms/g) ?? []).length).toBe(1);
    cleanup();

    // 4. Actual build failure invalidates stale ready probe and uses red X across badge, mode card, and bottom bar
    const compileFailed = renderDelivery({
      externalSdkProbe: readyProbe,
      externalSdkBuild: {
        passed: false,
        sdkRoot: '/opt/vendor/s32k3-sdk',
        stage: 'build',
        durationMs: 310,
        compiledUnits: 0,
        missingRequiredHeaders: [],
        summary: 'Config-Only GenData compilation against external SDK failed; see compiler log.',
        log: 'stderr: Can_PBcfg.c:42: error: undeclared Can_ConfigType',
        boundaryNotice: 'Software probe only.',
      },
    });
    const failBadge = compileFailed.getByTestId('external-sdk-status-badge');
    expect(failBadge.getAttribute('data-sdk-status')).toBe('build-failed');
    expect(failBadge.getAttribute('data-sdk-icon')).toBe('x');
    expect(failBadge.className).toContain('is-failed');
    expect(failBadge.className).not.toContain('is-ready');
    expect(failBadge.textContent).toBe(translate('shell.delivery.externalSdkStatusBuildFailed'));
    expect(compileFailed.queryByTestId('external-sdk-probe-result')).toBeNull();
    const failCard = compileFailed.getByTestId('delivery-mode-external-sdk');
    expect(failCard.getAttribute('data-sdk-status')).toBe('build-failed');
    expect(failCard.className).toContain('is-sdk-build-failed');
    expect(compileFailed.getByTestId('delivery-mode-external-sdk-status').textContent).toBe(
      translate('shell.delivery.externalSdkStatusBuildFailedCard'),
    );
    const failBottom = compileFailed.getByTestId('external-sdk-build-result');
    expect(failBottom.querySelector('.delivery-result-bar')?.className).toContain('error');
    const failStatusText = failBottom.querySelector('[role="status"]')?.textContent ?? '';
    expect(failStatusText).toBe(translate('shell.delivery.externalSdkVerifyBuildFailed'));
    expect(failBottom.textContent).not.toMatch(/0 个编译单元|0 units/);
    expect(failBottom.textContent).toContain('Can_ConfigType');
    cleanup();

    // 5. Configure failure & Stage failure: NEVER say Build failed / 0 units / raw generic compilation summary; preserve stderr
    for (const [stage, badgeKey, cardKey, statusKey, rawStderr] of [
      [
        'configure',
        'shell.delivery.externalSdkStatusConfigureFailed',
        'shell.delivery.externalSdkStatusConfigureFailedCard',
        'shell.delivery.externalSdkVerifyConfigureFailed',
        'CMake Error at CMakeLists.txt:14: compiler not found',
      ],
      [
        'stage',
        'shell.delivery.externalSdkStatusStageFailed',
        'shell.delivery.externalSdkStatusStageFailedCard',
        'shell.delivery.externalSdkVerifyStageFailed',
        'Failed to stage gendata/Can_Cfg.c: permission denied',
      ],
    ]) {
      const stageView = renderDelivery({
        externalSdkProbe: readyProbe,
        externalSdkBuild: {
          passed: false,
          sdkRoot: '/opt/vendor/s32k3-sdk',
          stage,
          durationMs: 42,
          compiledUnits: 0,
          missingRequiredHeaders: [],
          summary: 'Config-Only GenData compilation against external SDK failed; see compiler log.',
          log: rawStderr,
          boundaryNotice: 'Software probe only.',
        },
      });
      const stBadge = stageView.getByTestId('external-sdk-status-badge');
      expect(stBadge.getAttribute('data-sdk-status')).toBe('build-failed');
      expect(stBadge.getAttribute('data-sdk-icon')).toBe('x');
      expect(stBadge.className).toContain('is-failed');
      expect(stBadge.textContent).toBe(translate(badgeKey));
      expect(stBadge.textContent).not.toMatch(/编译失败|Build failed/);
      expect(stageView.queryByTestId('external-sdk-probe-result')).toBeNull();
      expect(stageView.getByTestId('delivery-mode-external-sdk-status').textContent).toBe(
        translate(cardKey),
      );
      const stBottom = stageView.getByTestId('external-sdk-build-result');
      const stStatus = stBottom.querySelector('[role="status"]')?.textContent ?? '';
      expect(stStatus).toBe(translate(statusKey));
      expect(stStatus).not.toMatch(/编译失败|Build failed|compilation.*failed/i);
      expect(stBottom.textContent).not.toMatch(/0 个编译单元|0 units/);
      expect(stBottom.textContent).toContain(rawStderr);
      cleanup();
    }

    // 6. deliveryActions.verifyExternalSdkBuild invalidates stale probe and keeps Toast aligned with bottom bar
    const runActionReport = async (report) => {
      const store = createWorkbenchStore();
      const stateRef = {
        current: store.patch({
          workspace: mockWorkspace({ integrationCandidate: true }),
          deliveryMode: 'config-only',
          externalSdkDirectory: '/opt/vendor/s32k3-sdk',
          externalSdkProbe: readyProbe,
          capabilities: mockCapabilities({ hasWorkspace: true, deliveryMode: 'config-only' }),
        }),
      };
      const patchState = (patch) => {
        stateRef.current = store.patch(patch);
      };
      const session = {
        get state() {
          return stateRef.current;
        },
        stateRef,
        capabilitiesRef: { current: stateRef.current.capabilities },
        epoch: { current: 1 },
        running: { current: false },
        externalSdkSeq: { current: 0 },
        pendingGuard: { current: null },
        pendingReplacement: { current: null },
        changeConfirmation: { current: null },
        catalogDecision: { current: null },
        field: (key) => (next) => {
          const prev = stateRef.current[key];
          patchState({ [key]: typeof next === 'function' ? next(prev) : next });
        },
        patchState,
        call: vi.fn(async () => report),
      };
      const markStage = vi.fn();
      const run = createOperationRunner(session, async () => {}, markStage);
      const actions = createDeliveryActions(session, {
        run,
        acceptView: vi.fn(),
        markStage,
        continueReplacement: vi.fn(async () => {}),
        unapplied: false,
        invalidateAfterEdit: vi.fn(),
        applyProject: vi.fn(),
        guardContext: vi.fn(async () => {}),
        replaceProject: vi.fn(async () => {}),
        acceptIntegration: vi.fn(),
      });
      actions.verifyExternalSdkBuild();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      return stateRef.current;
    };

    const afterConfigure = await runActionReport({
      passed: false,
      sdkRoot: '/opt/vendor/s32k3-sdk',
      stage: 'configure',
      durationMs: 38,
      compiledUnits: 0,
      missingRequiredHeaders: [],
      summary: 'Config-Only GenData compilation against external SDK failed; see compiler log.',
      log: 'CMake Error: missing generator',
      boundaryNotice: 'Software probe only.',
    });
    expect(afterConfigure.externalSdkProbe).toBeNull();
    expect(localize(afterConfigure.notice.text)).toBe(
      translate('shell.delivery.externalSdkVerifyConfigureFailed'),
    );
    expect(localize(afterConfigure.notice.text)).not.toMatch(/编译失败|Build failed/);
    expect(localize(afterConfigure.notice.detail)).toContain('CMake Error: missing generator');

    const afterBuildFail = await runActionReport({
      passed: false,
      sdkRoot: '/opt/vendor/s32k3-sdk',
      stage: 'build',
      durationMs: 240,
      compiledUnits: 0,
      missingRequiredHeaders: [],
      summary: 'Config-Only GenData compilation against external SDK failed; see compiler log.',
      log: 'Can_PBcfg.c:12: error: syntax error',
      boundaryNotice: 'Software probe only.',
    });
    expect(afterBuildFail.externalSdkProbe).toBeNull();
    expect(localize(afterBuildFail.notice.text)).toBe(
      translate('shell.delivery.externalSdkVerifyBuildFailed'),
    );
    expect(localize(afterBuildFail.notice.detail)).toContain('Can_PBcfg.c:12: error: syntax error');

    // 7. P1-2: verify_external_sdk_build IPC rejection (e.g. EXTERNAL_SDK_DIRECTORY after dir removed)
    //    must invalidate stale ready probe & inventory and persist failure after dismissing toast,
    //    while preserving race (seq), project-switch (epoch), and cancellation guards.
    const runActionRejection = async (rejectError, mutateInFlight = null) => {
      const store = createWorkbenchStore();
      const stateRef = {
        current: store.patch({
          workspace: mockWorkspace({ integrationCandidate: true }),
          deliveryMode: 'config-only',
          externalSdkDirectory: '/opt/vendor/s32k3-sdk',
          externalSdkProbe: readyProbe,
          externalSdkProbeError: null,
          externalSdkBuild: null,
          capabilities: mockCapabilities({ hasWorkspace: true, deliveryMode: 'config-only' }),
        }),
      };
      const patchState = (patch) => {
        stateRef.current = store.patch(patch);
      };
      const session = {
        get state() {
          return stateRef.current;
        },
        stateRef,
        capabilitiesRef: { current: stateRef.current.capabilities },
        epoch: { current: 1 },
        running: { current: false },
        externalSdkSeq: { current: 0 },
        pendingGuard: { current: null },
        pendingReplacement: { current: null },
        changeConfirmation: { current: null },
        catalogDecision: { current: null },
        field: (key) => (next) => {
          const prev = stateRef.current[key];
          patchState({ [key]: typeof next === 'function' ? next(prev) : next });
        },
        patchState,
        call: vi.fn(async () => {
          mutateInFlight?.(session);
          throw rejectError;
        }),
      };
      const markStage = vi.fn();
      const run = createOperationRunner(session, async () => {}, markStage);
      const actions = createDeliveryActions(session, {
        run,
        acceptView: vi.fn(),
        markStage,
        continueReplacement: vi.fn(async () => {}),
        unapplied: false,
        invalidateAfterEdit: vi.fn(),
        applyProject: vi.fn(),
        guardContext: vi.fn(async () => {}),
        replaceProject: vi.fn(async () => {}),
        acceptIntegration: vi.fn(),
      });
      actions.verifyExternalSdkBuild();
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      return stateRef.current;
    };

    const missingDirDiagnostic = [
      {
        category: 'input',
        code: 'EXTERNAL_SDK_DIRECTORY',
        file: '/opt/vendor/s32k3-sdk',
        object: null,
        message: 'External SDK directory does not exist: /opt/vendor/s32k3-sdk',
        remedy: 'Choose an existing external chip SDK directory.',
      },
    ];
    const afterReject = await runActionRejection(missingDirDiagnostic);
    expect(afterReject.externalSdkProbe).toBeNull();
    expect(afterReject.externalSdkBuild).toBeNull();
    expect(afterReject.externalSdkProbeError).not.toBeNull();
    expect(afterReject.externalSdkProbeError.path).toBe('/opt/vendor/s32k3-sdk');
    expect(localize(afterReject.externalSdkProbeError.message)).toContain(
      'External SDK directory does not exist',
    );
    expect(afterReject.notice?.tone).toBe('error');
    expect(afterReject.notice?.focusAction).toBe('external-sdk-input');

    // Dismiss toast (notice = null) and render IntegrationDelivery -> zero stale green check or old inventory
    const dismissedRejectView = renderDelivery({
      externalSdkProbe: afterReject.externalSdkProbe,
      externalSdkProbeError: afterReject.externalSdkProbeError,
      externalSdkBuild: afterReject.externalSdkBuild,
      notice: null,
    });
    const rejectBadge = dismissedRejectView.getByTestId('external-sdk-status-badge');
    expect(rejectBadge.getAttribute('data-sdk-status')).toBe('probe-failed');
    expect(rejectBadge.getAttribute('data-sdk-icon')).toBe('x');
    expect(rejectBadge.className).toContain('is-failed');
    expect(rejectBadge.className).not.toContain('is-ready');
    expect(rejectBadge.textContent).toBe(translate('shell.delivery.externalSdkStatusFailed'));
    expect(rejectBadge.textContent).not.toContain(
      language === 'zh-CN' ? '必需头文件齐全' : 'Required headers found',
    );
    const rejectCard = dismissedRejectView.getByTestId('delivery-mode-external-sdk');
    expect(rejectCard.getAttribute('data-sdk-status')).toBe('probe-failed');
    expect(rejectCard.className).toContain('is-sdk-probe-failed');
    expect(dismissedRejectView.getByTestId('delivery-mode-external-sdk-status').textContent).toBe(
      translate('shell.delivery.externalSdkStatusFailed'),
    );
    expect(dismissedRejectView.queryByTestId('external-sdk-probe-result')).toBeNull();
    const rejectCallout = dismissedRejectView.getByTestId('external-sdk-probe-error');
    expect(rejectCallout.textContent).toContain(
      translate('shell.delivery.externalSdkProbeFailedTitle'),
    );
    expect(rejectCallout.textContent).toContain('/opt/vendor/s32k3-sdk');
    expect(rejectCallout.textContent).toContain('External SDK directory does not exist');
    expect(rejectCallout.textContent).toContain('Choose an existing external chip SDK directory.');
    expect(dismissedRejectView.getByTestId('external-sdk-verify-btn').disabled).toBe(true);
    cleanup();

    // Non-directory rejections (SOURCE_CHANGED, WORKBENCH_CONTEXT tools missing, AND mid-flight
    // ARXML change caught by verify_saved_sources before returning report) must clear stale green check,
    // use neutral incomplete/blocked copy (NEVER "未开始" / "not started" / directory probe failed),
    // omit focusAction='external-sdk-input' on the toast, and keep Verify retry enabled.
    for (const [diagCode, diagMessage, diagRemedy] of [
      [
        'SOURCE_CHANGED',
        'Project source files changed externally on disk.',
        'Reload external changes and retry build verification.',
      ],
      [
        'WORKBENCH_CONTEXT',
        'Execution tools are not configured for this build target.',
        'Configure CMake and a C compiler in Settings and retry.',
      ],
      [
        'WORKBENCH_CONTEXT',
        'Saved ARXML source files changed on disk before verification finished.',
        'Reload the project and run external SDK verification again.',
      ],
    ]) {
      const nonDirDiagnostic = [
        {
          category: diagCode === 'SOURCE_CHANGED' ? 'input' : 'tool',
          code: diagCode,
          file: diagCode === 'SOURCE_CHANGED' ? 'app/App.c' : null,
          object: null,
          message: diagMessage,
          remedy: diagRemedy,
        },
      ];
      const afterContextReject = await runActionRejection(nonDirDiagnostic);
      expect(afterContextReject.externalSdkProbe).toBeNull();
      expect(afterContextReject.externalSdkBuild).toBeNull();
      expect(afterContextReject.externalSdkProbeError?.kind).toBe('context');
      expect(afterContextReject.notice?.tone).toBe('error');
      expect(afterContextReject.notice?.focusAction).toBeUndefined();

      const contextView = renderDelivery({
        externalSdkProbe: afterContextReject.externalSdkProbe,
        externalSdkProbeError: afterContextReject.externalSdkProbeError,
        externalSdkBuild: afterContextReject.externalSdkBuild,
        notice: null,
      });
      const ctxBadge = contextView.getByTestId('external-sdk-status-badge');
      expect(ctxBadge.getAttribute('data-sdk-status')).toBe('build-failed');
      expect(ctxBadge.getAttribute('data-sdk-icon')).toBe('x');
      expect(ctxBadge.className).toContain('is-failed');
      expect(ctxBadge.className).not.toContain('is-ready');
      expect(ctxBadge.textContent).toBe(translate('shell.delivery.externalSdkStatusCheckBlocked'));
      expect(ctxBadge.textContent).not.toMatch(/未开始|not started/i);
      expect(ctxBadge.textContent).not.toContain(
        translate('shell.delivery.externalSdkStatusFailed'),
      );
      expect(ctxBadge.textContent).not.toContain(
        translate('shell.delivery.externalSdkStatusBuildFailed'),
      );
      const ctxCard = contextView.getByTestId('delivery-mode-external-sdk');
      expect(ctxCard.getAttribute('data-sdk-status')).toBe('build-failed');
      expect(ctxCard.className).toContain('is-sdk-build-failed');
      expect(contextView.getByTestId('delivery-mode-external-sdk-status').textContent).toBe(
        translate('shell.delivery.externalSdkStatusCheckBlockedCard'),
      );
      expect(contextView.queryByTestId('external-sdk-probe-result')).toBeNull();
      const ctxCallout = contextView.getByTestId('external-sdk-probe-error');
      expect(ctxCallout.textContent).toContain(
        translate('shell.delivery.externalSdkCheckFailedTitle'),
      );
      expect(ctxCallout.textContent).not.toMatch(/未开始|not started/i);
      expect(ctxCallout.textContent).not.toContain(
        translate('shell.delivery.externalSdkProbeFailedTitle'),
      );
      expect(ctxCallout.textContent).toContain(diagMessage);
      expect(ctxCallout.textContent).toContain(diagRemedy);
      expect(contextView.queryByTestId('external-sdk-probe-error-path')).toBeNull();
      expect(contextView.queryByTestId('external-sdk-error-focus-btn')).toBeNull();
      expect(contextView.getByTestId('external-sdk-verify-btn').disabled).toBe(false);
      cleanup();
    }

    // Stale seq rejection must NOT clobber newer probe state
    const afterStaleSeq = await runActionRejection(missingDirDiagnostic, (s) => {
      s.externalSdkSeq.current += 1;
    });
    expect(afterStaleSeq.externalSdkProbe).toEqual(readyProbe);
    expect(afterStaleSeq.externalSdkProbeError).toBeNull();

    // Project switch / invalidateOperation (epoch bump) must NOT clobber state
    const afterEpochBump = await runActionRejection(missingDirDiagnostic, (s) => {
      s.epoch.current += 1;
    });
    expect(afterEpochBump.externalSdkProbe).toEqual(readyProbe);
    expect(afterEpochBump.externalSdkProbeError).toBeNull();

    // Backend cancellation errors (direct localized message AND PlanDiagnostic-wrapped command_failed
    // with status=Cancelled / owner_cancelled) must NOT clobber ready probe into a fake probeError
    // and must NOT attach focusAction='external-sdk-input'.
    for (const cancelledError of [
      message('backend.execution.owner_cancelled'),
      [
        {
          category: 'tool',
          code: 'EXTERNAL_SDK_DIRECTORY',
          file: null,
          object: null,
          message: message('backend.execution.command_failed', {
            command: 'cmake --build',
            cwd: '/tmp/sdk',
            status: 'Cancelled',
            exitCode: 'None',
            scope: 'scope-1',
            pid: '123',
            stdout: '/tmp/out',
            stderr: '/tmp/err',
            output: '',
          }),
          remedy: message('backend.external_sdk.directory_remedy'),
        },
      ],
      [
        {
          category: 'tool',
          code: 'WORKBENCH_CONTEXT',
          file: null,
          object: null,
          message: message('backend.workbench.operation_cancelled'),
          remedy: message('backend.workbench.resolve_context'),
        },
      ],
    ]) {
      const afterCancelled = await runActionRejection(cancelledError);
      expect(afterCancelled.externalSdkProbe).toEqual(readyProbe);
      expect(afterCancelled.externalSdkProbeError).toBeNull();
      expect(afterCancelled.notice?.focusAction).toBeUndefined();
    }
  },
);

test.each(languages)(
  '%s: preview dialog banners, pre-preview directory hint, and ContainerView LIN/non-LIN branches expose consistent copy role and key',
  (language) => {
    previewLanguage(language);
    const baseController = withCommands(
      mockController({
        workspace: mockWorkspace({ integrationCandidate: true }),
        capabilities: mockCapabilities({ hasWorkspace: true }),
      }),
    );

    // 1. All 4 preview dialogs stamp data-copy-role="standing" and registered data-copy-key
    function PreviewDialogsHarness() {
      const locale = useLocale();
      const [appFile, setAppFile] = React.useState('app/App.c');
      const [projFile, setProjFile] = React.useState('project.autra');
      const [dbcChan, setDbcChan] = React.useState('CAN0');
      return React.createElement(
        React.Fragment,
        null,
        renderApplicationPreview(
          {
            ...baseController,
            applicationPreview: {
              slots: [],
              files: [{ path: 'app/App.c', contents: '/* seed */' }],
              manifestBefore: '{}',
              manifestAfter: '{}',
            },
            initializeApplicationPreviewed: vi.fn(),
            setApplicationPreview: vi.fn(),
          },
          locale,
          appFile,
          setAppFile,
        ),
        renderSavePreview(
          {
            ...baseController,
            savePreview: {
              files: [{ path: 'ecu.arxml', changed: true, before: '<A/>', after: '<B/>' }],
            },
            previewPath: 'ecu.arxml',
            setPreviewPath: vi.fn(),
            cancelSavePreview: vi.fn(),
            confirmSave: vi.fn(),
          },
          locale,
        ),
        renderProjectPreview(
          {
            ...baseController,
            projectPreview: {
              kind: 'create',
              directory: '/tmp/new-ecu',
              files: [{ path: 'project.autra', contents: '{}' }],
              extensions: [],
            },
            confirmProjectPreview: vi.fn(),
            setProjectPreview: vi.fn(),
          },
          locale,
          projFile,
          setProjFile,
        ),
        renderDbcExportPreview(
          {
            ...baseController,
            dbcExportDirectory: '/tmp/dbc-out',
            dbcExportPreview: {
              channels: [
                {
                  channelName: 'CAN0',
                  fileName: 'CAN0.dbc',
                  frameCount: 1,
                  signalCount: 2,
                  bitrate: 500000,
                  contents: 'VERSION ""',
                },
              ],
            },
            setDbcExportDirectory: vi.fn(),
            setDbcExportPreview: vi.fn(),
            confirmExportDbc: vi.fn(),
          },
          locale,
          dbcChan,
          setDbcChan,
        ),
      );
    }

    render(React.createElement(PreviewDialogsHarness));
    const bannerNotes = [...document.querySelectorAll('.preview-banner-note')];
    expect(bannerNotes).toHaveLength(4);
    expect(
      bannerNotes.map((el) => [
        el.getAttribute('data-copy-role'),
        el.getAttribute('data-copy-key'),
      ]),
    ).toEqual([
      ['standing', 'workflow.application.explanation'],
      ['standing', 'workflow.save.explanation'],
      ['standing', 'workflow.project.previewExplanation'],
      ['standing', 'workflow.dbc.exportExplanation'],
    ]);
    for (const el of bannerNotes) {
      expect(STANDING_COPY_KEYS).toContain(el.getAttribute('data-copy-key'));
    }
    cleanup();

    // 2. IntegrationDelivery pre-preview directory hint carries standing role + mode-specific key
    for (const [mode, expectedKey] of [
      ['standalone-virtual-ecu', 'shell.delivery.directoryHint'],
      ['config-only', 'shell.delivery.directoryHintConfigOnly'],
    ]) {
      const view = render(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(IntegrationDelivery, {
            controller: withCommands(
              mockController({
                workspace: mockWorkspace({ integrationCandidate: true }),
                capabilities: mockCapabilities({ hasWorkspace: true, deliveryMode: mode }),
                deliveryMode: mode,
              }),
            ),
            active: true,
          }),
        ),
      );
      const statusEl = view.container.querySelector('.delivery-result-bar [role="status"]');
      expect(statusEl?.getAttribute('data-copy-role')).toBe('standing');
      expect(statusEl?.getAttribute('data-copy-key')).toBe(expectedKey);
      expect(statusEl?.textContent).toBe(translate(expectedKey));
      cleanup();
    }

    // 3. ContainerView unconfigured banner aligns role/key across LIN linError, non-LIN linError, and non-LIN default
    const projection = {
      workspaceEpoch: 'epoch',
      profile: 'singlecore-ecu-v1',
      release: 'R24-11',
      inputFingerprint: 'fp',
      definitionFingerprint: 'def',
      projectPath: '/tmp/ecu',
      dirty: false,
      sources: [],
      objects: [],
      fields: [],
      references: [],
      diagnostics: [],
      validation: [],
      capabilities: [],
      referenceCandidates: [],
      instanceDefinitions: [],
      extensionDefinitions: [],
    };
    for (const [hint, expectedRole, expectedKey] of [
      [{ moduleId: 'Lin', reason: 'linError' }, 'standing', 'editor.arch.unconfiguredLinBody'],
      [
        { moduleId: 'Can', reason: 'linError' },
        'diagnostic',
        'editor.arch.unconfiguredBannerLinError',
      ],
      [{ moduleId: 'Can', reason: 'default' }, 'standing', 'editor.arch.unconfiguredBannerBody'],
    ]) {
      const view = render(
        React.createElement(
          TooltipProvider,
          null,
          React.createElement(ContainerView, {
            controller: withCommands(
              mockController({
                workspace: mockWorkspace({ integrationCandidate: true }),
                projection,
                activeObjectId: null,
                unconfiguredModuleHint: hint,
              }),
            ),
          }),
        ),
      );
      const p = view.getByTestId('unconfigured-module-banner').querySelector('p.field-help');
      expect(p?.getAttribute('data-copy-role')).toBe(expectedRole);
      expect(p?.getAttribute('data-copy-key')).toBe(expectedKey);
      cleanup();
    }
  },
);

test.each(languages)(
  '%s: Com gateway mode never claims ARXML configured when 0 mappings exist, and last CAN channel removal preserves risk & undo scope',
  (language) => {
    previewLanguage(language);
    const controller = mockController({
      workspace: mockWorkspace(),
      capabilities: mockCapabilities({ hasWorkspace: true }),
    });
    const emptyComModel = {
      projected: true,
      channels: [
        { id: 'CAN0', name: 'CAN0', controllerId: 0 },
        { id: 'CAN1', name: 'CAN1', controllerId: 1 },
      ],
      pdurRoutes: [],
      comMappings: [],
      otherRoutes: [],
      cycles: [],
      pdurEndpoints: [],
      comSignals: [],
      pdurCount: 0,
      comMappingCount: 0,
      otherCount: 0,
      canAuthorPdur: true,
      pdurAuthorBlockedReason: null,
      canAuthorComGw: true,
      comGwAuthorBlockedReason: null,
      comGwGenerationSupported: false,
      comGwGenerationNotice: '',
    };

    const gwView = render(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(CommunicationGatewayPanel, {
          controller,
          model: emptyComModel,
          idRadix: 'hex',
          gwMode: 'com',
          onChangeGwMode: vi.fn(),
          sourceChannelFilter: 'all',
          onChangeSourceChannel: vi.fn(),
          targetChannelFilter: 'all',
          onChangeTargetChannel: vi.fn(),
          sourcePduFilter: null,
          onClearSourcePduFilter: vi.fn(),
          selectedRouteId: null,
          onSelectRouteId: vi.fn(),
          onLocateMatrix: vi.fn(),
          onOpenAddChannel: vi.fn(),
          dbcActionReasonText: '',
        }),
      ),
    );
    const notice = gwView.getByTestId('gw-com-generation-notice');
    expect(notice.textContent).toContain(translate('editor.comm.gw.comGenNoticeTitle'));
    expect(notice.textContent).toContain(translate('editor.comm.gw.comGenNoticeBody'));
    expect(notice.textContent).not.toContain(translate('editor.comm.gw.configWrittenBadge'));
    cleanup();

    function RemovalHarness() {
      const locale = useLocale();
      return React.createElement(CanChannelRemovalDialog, {
        locale,
        controller: {
          ...controller,
          canChannelRemovalOpen: true,
          canChannelRemovalTarget: { channelName: 'CAN0', clusterPath: '/Extract/CAN0' },
          canChannelRemovalPreview: {
            revision: 'rev-1',
            canApply: true,
            channelName: 'CAN0',
            clusterShortName: 'CAN0',
            clusterPath: '/Extract/CAN0',
            remainingChannels: 0,
            stats: {
              channelName: 'CAN0',
              clusterPath: '/Extract/CAN0',
              removedFrames: 2,
              removedSignals: 6,
              removedSignalGroups: 0,
              removedObjects: 12,
              remainingChannels: 0,
              changedFiles: 1,
            },
            removedPaths: ['/Extract/CAN0'],
            referenceImpacts: [],
            findings: [],
            preserved: { otherChannels: [], preservedModules: ['Os', 'Dcm'], diagnosticFrames: [] },
            files: [{ path: 'ecu.arxml', changed: true, before: '<A/>', after: '<B/>' }],
          },
          closeCanChannelRemoval: vi.fn(),
          confirmCanChannelRemoval: vi.fn(),
          setCanChannelRemovalDiffPath: vi.fn(),
          canChannelRemovalDiffPath: 'ecu.arxml',
        },
      });
    }

    const removalView = render(React.createElement(RemovalHarness));
    const zeroHint = removalView.getByTestId('can-remove-zero-channel-hint');
    expect(zeroHint.textContent).toBe(translate('workflow.dbc.removeZeroChannelHint'));
    expect(zeroHint.textContent).toMatch(/Ctrl\+Z/);
    expect(findInternalCopyViolations(removalView.container.textContent ?? '')).toEqual([]);
  },
);

/**
 * Extracts string-literal union members for exported type aliases in `ui/src/ipc/bindings.ts`
 * using the TypeScript compiler AST so multi-line formatting and comments are handled accurately.
 */
function parseBindingStringUnions(bindingsSource) {
  const sourceFile = ts.createSourceFile(
    'bindings.ts',
    bindingsSource,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const unions = new Map();

  const collectLiterals = (typeNode, out) => {
    if (ts.isUnionTypeNode(typeNode)) {
      for (const member of typeNode.types) {
        if (!collectLiterals(member, out)) return false;
      }
      return out.length > 0;
    }
    if (ts.isParenthesizedTypeNode(typeNode)) {
      return collectLiterals(typeNode.type, out);
    }
    if (ts.isLiteralTypeNode(typeNode) && ts.isStringLiteral(typeNode.literal)) {
      out.push(typeNode.literal.text);
      return true;
    }
    return false;
  };

  for (const stmt of sourceFile.statements) {
    if (!ts.isTypeAliasDeclaration(stmt)) continue;
    const isExported = stmt.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword);
    if (!isExported) continue;
    const members = [];
    if (collectLiterals(stmt.type, members)) {
      unions.set(stmt.name.text, members);
    }
  }
  return unions;
}

/**
 * Validates that every member of each IPC union type in `bindings.ts` has non-empty `zh-CN` and `en`
 * entries under its declared i18n key prefix(es), and optionally rejects drifted sibling keys.
 */
function validateBindingEnumI18nCoverage(unions, uiCatalogs, bindingsSpec) {
  const failures = [];
  for (const { typeName, prefixes, strictPrefix = true, expectedMinMembers = 1 } of bindingsSpec) {
    const members = unions.get(typeName);
    if (!members || members.length < expectedMinMembers) {
      failures.push(
        `bindings.ts: expected string-literal union ${typeName} with >= ${expectedMinMembers} member(s), got ${members ? members.length : 'missing'}`,
      );
      continue;
    }
    const memberSet = new Set(members);
    for (const prefix of prefixes) {
      for (const language of languages) {
        const dict = uiCatalogs[language];
        for (const member of members) {
          const key = `${prefix}${member}`;
          const value = dict[key];
          if (typeof value !== 'string' || value.trim().length === 0) {
            failures.push(
              `${language}: missing or empty i18n key "${key}" for ${typeName}.${member}`,
            );
          }
        }
        if (strictPrefix) {
          for (const key of Object.keys(dict)) {
            if (!key.startsWith(prefix)) continue;
            const suffix = key.slice(prefix.length);
            if (!suffix.includes('.') && !memberSet.has(suffix)) {
              failures.push(
                `${language}: drifted/orphan i18n key "${key}" not in bindings.ts union ${typeName}`,
              );
            }
          }
        }
      }
    }
  }
  return failures;
}

/**
 * Scans a TS/TSX source file via AST for dynamic template-literal or string-concatenation keys
 * passed as the first argument to `t(...)` or `translate(...)`.
 */
/**
 * Scans a TS/TSX source file via AST for dynamic i18n keys (interpolated templates, `+`
 * concatenation, dynamic ternary/logical branches, or local variables assigned dynamic keys)
 * passed as the first argument to tracked translation bindings (`translate`, `useLocale().t`,
 * `useTranslation().t`, `i18n.t`, including local aliases and typed callback parameters).
 * Unrelated receivers such as `metrics.t(a + b)` are ignored.
 */
function findDynamicTranslateKeyCalls(source, fileName) {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const hits = [];

  const localeHookNames = new Set(['useLocale', 'useTranslation']);
  const rootScope = {
    translatorFns: new Set(),
    translatorObjects: new Set(),
    dynamicVars: new Set(),
    staticVars: new Set(),
  };

  // Pre-collect top-level i18n imports so hoisted calls / helpers see imported aliases.
  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const spec = stmt.moduleSpecifier.text;
    const isI18nImport =
      /(?:^|\/)i18n(?:\/index)?$/u.test(spec) ||
      spec === 'react-i18next' ||
      (fileName.startsWith('src/i18n/') && spec === './index');
    if (!isI18nImport) continue;
    const named = stmt.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    for (const el of named.elements) {
      const imported = (el.propertyName ?? el.name).text;
      const local = el.name.text;
      if (imported === 'translate' || imported === 't') {
        rootScope.translatorFns.add(local);
      } else if (imported === 'i18n') {
        rootScope.translatorObjects.add(local);
      } else if (imported === 'useLocale' || imported === 'useTranslation') {
        localeHookNames.add(local);
      }
    }
  }

  const scopes = [rootScope];
  const currentScope = () => scopes[scopes.length - 1];
  const pushScope = () => {
    scopes.push({
      translatorFns: new Set(),
      translatorObjects: new Set(),
      dynamicVars: new Set(),
      staticVars: new Set(),
    });
  };
  const popScope = () => {
    scopes.pop();
  };

  const hasTranslatorFn = (name) => {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      if (scopes[i].translatorFns.has(name)) return true;
    }
    return false;
  };

  const hasTranslatorObject = (name) => {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      if (scopes[i].translatorObjects.has(name)) return true;
    }
    return false;
  };

  const isDynamicVar = (name) => {
    for (let i = scopes.length - 1; i >= 0; i -= 1) {
      if (scopes[i].staticVars.has(name)) return false;
      if (scopes[i].dynamicVars.has(name)) return true;
    }
    return false;
  };

  const isLocaleHookCall = (expr) => {
    if (!expr || !ts.isCallExpression(expr)) return false;
    const callee = expr.expression;
    return ts.isIdentifier(callee) && localeHookNames.has(callee.text);
  };

  const propertyKey = (name) => {
    if (!name) return undefined;
    if (ts.isComputedPropertyName(name))
      return ts.isStringLiteralLike(name.expression) ? name.expression.text : undefined;
    return name.text;
  };
  const memberKey = (expr) =>
    ts.isPropertyAccessExpression(expr)
      ? expr.name.text
      : ts.isElementAccessExpression(expr) && ts.isStringLiteralLike(expr.argumentExpression)
        ? expr.argumentExpression.text
        : undefined;
  const isTranslatorObjectExpr = (expr) => {
    if (!expr) return false;
    if (isLocaleHookCall(expr)) return true;
    if (ts.isIdentifier(expr) && hasTranslatorObject(expr.text)) return true;
    if (memberKey(expr) === 'locale') return true;
    return false;
  };

  const isTranslatorFnExpr = (expr) => {
    if (!expr) return false;
    if (ts.isIdentifier(expr) && hasTranslatorFn(expr.text)) return true;
    if (['t', 'translate'].includes(memberKey(expr)) && isTranslatorObjectExpr(expr.expression)) {
      return true;
    }
    return false;
  };

  const isDynamicKeyExpr = (node) => {
    if (!node) return false;
    if (ts.isTemplateExpression(node)) return true;
    if (ts.isElementAccessExpression(node)) return isDynamicKeyExpr(node.argumentExpression);

    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.PlusEqualsToken) return true;
      if (
        op === ts.SyntaxKind.BarBarToken ||
        op === ts.SyntaxKind.QuestionQuestionToken ||
        op === ts.SyntaxKind.AmpersandAmpersandToken
      ) {
        return isDynamicKeyExpr(node.left) || isDynamicKeyExpr(node.right);
      }
      return false;
    }
    if (ts.isConditionalExpression(node)) {
      return isDynamicKeyExpr(node.whenTrue) || isDynamicKeyExpr(node.whenFalse);
    }
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node)
    ) {
      return isDynamicKeyExpr(node.expression);
    }
    if (ts.isIdentifier(node)) {
      return isDynamicVar(node.text);
    }
    return false;
  };

  // Register the local name (including nested aliases) in its declaring scope.
  const registerBinding = (name) => {
    if (ts.isIdentifier(name)) currentScope().staticVars.add(name.text);
    else
      for (const element of name.elements) {
        if (ts.isBindingElement(element)) registerBinding(element.name);
      }
  };

  const registerParameters = (params) => {
    const scope = currentScope();
    for (const param of params) {
      registerBinding(param.name);
      const typeText = param.type ? param.type.getText(sourceFile) : '';
      if (ts.isIdentifier(param.name)) {
        const name = param.name.text;
        if (name === 't' || name === 'translate') {
          scope.translatorFns.add(name);
        } else if (name === 'locale' || /\buseLocale\b/u.test(typeText)) {
          if (/\['t'\]|\["t"\]/u.test(typeText)) {
            scope.translatorFns.add(name);
          } else {
            scope.translatorObjects.add(name);
          }
        }
      } else if (ts.isObjectBindingPattern(param.name)) {
        for (const el of param.name.elements) {
          if (!ts.isIdentifier(el.name)) continue;
          const prop = propertyKey(el.propertyName ?? el.name);
          const local = el.name.text;
          if (prop === 't' || prop === 'translate') {
            scope.translatorFns.add(local);
          } else if (prop === 'locale') {
            scope.translatorObjects.add(local);
          }
        }
      }
    }
  };

  const recordVariableDecl = (decl) => {
    const scope = currentScope();
    const init = decl.initializer;
    if (!ts.isIdentifier(decl.name)) registerBinding(decl.name);
    if (ts.isObjectBindingPattern(decl.name) && isTranslatorObjectExpr(init)) {
      for (const el of decl.name.elements) {
        if (!ts.isIdentifier(el.name)) continue;
        const prop = propertyKey(el.propertyName ?? el.name);
        const local = el.name.text;
        if (prop === 't' || prop === 'translate') {
          scope.translatorFns.add(local);
        }
      }
      return;
    }
    if (!ts.isIdentifier(decl.name)) return;
    const varName = decl.name.text;
    if (isTranslatorObjectExpr(init)) {
      scope.translatorObjects.add(varName);
    } else if (isTranslatorFnExpr(init)) {
      scope.translatorFns.add(varName);
    }
    if (init && isDynamicKeyExpr(init)) {
      scope.dynamicVars.add(varName);
      scope.staticVars.delete(varName);
    } else {
      scope.staticVars.add(varName);
      scope.dynamicVars.delete(varName);
    }
  };

  // Only this guarded call in known() may translate open-ended product identifiers.
  const guardedLookup = (node) => {
    if (fileName !== 'src/shared/ui/labels.ts') return false;
    const conditional = node.parent;
    const ret = conditional.parent;
    const fn = ret.parent?.parent;
    return (
      ts.isConditionalExpression(conditional) &&
      conditional.whenTrue === node &&
      ts.isReturnStatement(ret) &&
      fn &&
      ts.isFunctionDeclaration(fn) &&
      fn.name?.text === 'known' &&
      conditional.getText(sourceFile) === 'i18n.exists(key) ? translate(key) : value'
    );
  };

  const visit = (node) => {
    if (ts.isFunctionLike(node)) {
      pushScope();
      registerParameters(node.parameters);
      if (node.body) visit(node.body);
      popScope();
      return;
    }

    if (ts.isBlock(node) || ts.isCaseClause(node) || ts.isDefaultClause(node)) {
      pushScope();
      ts.forEachChild(node, visit);
      popScope();
      return;
    }

    if (ts.isVariableDeclaration(node)) {
      if (node.initializer) visit(node.initializer);
      recordVariableDecl(node);
      return;
    }

    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken) &&
      ts.isIdentifier(node.left)
    ) {
      visit(node.right);
      const name = node.left.text;
      // A conditional write can reach the outer binding after this block exits.
      const scope =
        scopes.findLast((s) => s.staticVars.has(name) || s.dynamicVars.has(name)) ?? currentScope();
      if (
        node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken ||
        isDynamicKeyExpr(node.right)
      ) {
        scope.dynamicVars.add(node.left.text);
        scope.staticVars.delete(node.left.text);
      } else if (
        scope === currentScope() &&
        ts.isExpressionStatement(node.parent) &&
        (ts.isBlock(node.parent.parent) || ts.isSourceFile(node.parent.parent))
      ) {
        scope.staticVars.add(node.left.text);
        scope.dynamicVars.delete(node.left.text);
      }
      return;
    }

    if (ts.isCallExpression(node) && node.arguments.length > 0) {
      if (isTranslatorFnExpr(node.expression)) {
        const firstArg = node.arguments[0];
        if (isDynamicKeyExpr(firstArg) && !guardedLookup(node)) {
          const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
          hits.push(`${fileName}:${line + 1}: ${firstArg.getText(sourceFile)}`);
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return hits;
}

const IPC_UNION_I18N_SPECS = [
  {
    typeName: 'GatewayPduOwnerKind',
    prefixes: ['editor.comm.gw.ownerLabel.'],
    strictPrefix: true,
    expectedMinMembers: 8,
  },
  {
    typeName: 'ToolchainToolStatus',
    prefixes: ['shell.doctor.status.'],
    strictPrefix: true,
    expectedMinMembers: 4,
  },
  {
    typeName: 'ToolDiscoverySource',
    prefixes: ['shell.doctor.source.'],
    strictPrefix: true,
    expectedMinMembers: 4,
  },
  {
    typeName: 'DbcNoticeSeverity',
    prefixes: ['workflow.dbc.removeFindingSeverity.'],
    strictPrefix: true,
    expectedMinMembers: 3,
  },
  {
    typeName: 'DbcNameRemapKind',
    prefixes: ['workflow.dbc.addRemapKind.'],
    strictPrefix: true,
    expectedMinMembers: 4,
  },
  {
    typeName: 'DbcDeltaChangeKind',
    prefixes: ['workflow.dbc.deltaKind.'],
    strictPrefix: true,
    expectedMinMembers: 3,
  },
  {
    typeName: 'DbcReferenceCategory',
    prefixes: ['workflow.dbc.deltaRefCat.'],
    strictPrefix: true,
    expectedMinMembers: 5,
  },
  {
    typeName: 'DiagnosticCategory',
    prefixes: ['shell.integration.category.', 'editor.category.'],
    strictPrefix: true,
    expectedMinMembers: 4,
  },
  {
    typeName: 'ValueKind',
    prefixes: ['editor.valueKind.'],
    strictPrefix: true,
    expectedMinMembers: 7,
  },
  {
    typeName: 'ValidationScope',
    prefixes: ['editor.scope.'],
    strictPrefix: true,
    expectedMinMembers: 4,
  },
  {
    typeName: 'Severity',
    prefixes: ['editor.severity.'],
    strictPrefix: true,
    expectedMinMembers: 3,
  },
  {
    typeName: 'ValidationStatus',
    prefixes: ['editor.status.'],
    strictPrefix: false,
    expectedMinMembers: 4,
  },
  {
    typeName: 'PreflightStatus',
    prefixes: ['editor.status.'],
    strictPrefix: false,
    expectedMinMembers: 3,
  },
  {
    typeName: 'VerificationOutcome',
    prefixes: ['editor.status.'],
    strictPrefix: false,
    expectedMinMembers: 3,
  },
  {
    typeName: 'BuildTarget',
    prefixes: ['shell.target.'],
    strictPrefix: true,
    expectedMinMembers: 2,
  },
  {
    typeName: 'ExecutionToolKind',
    prefixes: ['shell.settings.'],
    strictPrefix: false,
    expectedMinMembers: 6,
  },
];

test('IPC union i18n gate: every bindings.ts enum member has non-empty zh-CN/en keys and zero drifted siblings', () => {
  const bindingsSource = readFileSync('src/ipc/bindings.ts', 'utf8');
  const unions = parseBindingStringUnions(bindingsSource);

  expect(unions.get('GatewayPduOwnerKind')).toEqual([
    'dedicated',
    'com',
    'dcm',
    'canTp',
    'canNm',
    'cdd',
    'gateway',
    'unknown',
  ]);

  expect(validateBindingEnumI18nCoverage(unions, catalogs.ui, IPC_UNION_I18N_SPECS)).toEqual([]);

  // Negative self-test: deleting or lowercasing `canTp` MUST fail the gate loudly.
  const brokenCatalogs = {
    'zh-CN': { ...catalogs.ui['zh-CN'] },
    en: { ...catalogs.ui.en },
  };
  delete brokenCatalogs['zh-CN']['editor.comm.gw.ownerLabel.canTp'];
  delete brokenCatalogs.en['editor.comm.gw.ownerLabel.canTp'];
  brokenCatalogs['zh-CN']['editor.comm.gw.ownerLabel.cantp'] = 'CanTp 占用';
  brokenCatalogs.en['editor.comm.gw.ownerLabel.cantp'] = 'Owned by CanTp';

  const negativeFailures = validateBindingEnumI18nCoverage(unions, brokenCatalogs, [
    IPC_UNION_I18N_SPECS[0],
  ]);
  expect(negativeFailures).toContain(
    'zh-CN: missing or empty i18n key "editor.comm.gw.ownerLabel.canTp" for GatewayPduOwnerKind.canTp',
  );
  expect(negativeFailures).toContain(
    'en: missing or empty i18n key "editor.comm.gw.ownerLabel.canTp" for GatewayPduOwnerKind.canTp',
  );
  expect(negativeFailures).toContain(
    'zh-CN: drifted/orphan i18n key "editor.comm.gw.ownerLabel.cantp" not in bindings.ts union GatewayPduOwnerKind',
  );
});

test('static i18n key gate: zero interpolated template, concatenation, conditional/logical dynamic branch, aliased, or indirect keys passed to translators in ui/src', () => {
  // Negative self-tests: every dynamic key pattern MUST be rejected.
  const badSamples = [
    [
      'template literal',
      'export const Bad = (t: (k: string) => string, k: string) => t(`editor.comm.gw.ownerLabel.${k}`);',
    ],
    ['direct hook', 'useLocale().t("editor."+kind)'],
    [
      'outer let',
      'const {t}=useLocale(); let k="save"; if(ok){k=`x.${kind}`;}else{k="save";} t(k)',
    ],
    ['uninitialized outer let', 'const {t}=useLocale(); let k; if(ok){k="x."+kind;} t(k)'],
    ['compound key', 'const {t}=useLocale(); let k="editor.comm."; k += kind; t(k);'],
    [
      'outer destructured key',
      'const {t}=useLocale(); let { k } = src; if (ok) { k = `x.${kind}`; } t(k);',
    ],
    ['nested alias', 'const {t}=useLocale(); let [{id:k}] = src; if(ok){ k += kind; } t(k);'],
    ['computed method', 'const l=useLocale(); l["t"]("x."+kind)'],
    ['member template', 'useLocale()[`t`](`x.${kind}`)'],
    ['computed destructuring', 'const {["t"]:tr}=useLocale(); tr("x."+kind)'],
    ['indexed template key', 'const {t}=useLocale(); t(labels[`x.${kind}`])'],
    [
      'direct string addition',
      'export const Bad = (t: (k: string) => string, k: string) => t("editor.comm.gw.ownerLabel." + k);',
    ],
    [
      'conditional ternary branch',
      'export const Bad = (t: (k: string) => string, ok: boolean, k: string) => t(ok ? "action.save" : "editor.comm." + k);',
    ],
    [
      'logical fallback branch',
      'export const Bad = (t: (k: string) => string, fallback: string | null, k: string) => t(fallback ?? `editor.comm.${k}`);',
    ],
    [
      'imported translate alias',
      'import { translate as tr } from "../i18n"; export const bad = (k: string) => tr("editor.comm." + k);',
    ],
    [
      'useLocale destructured alias',
      'import { useLocale } from "../i18n"; export function Bad({ k }: { k: string }) { const { t: tr } = useLocale(); return tr(`editor.comm.${k}`); }',
    ],
    [
      'useLocale receiver object',
      'import { useLocale } from "../i18n"; export function Bad({ k }: { k: string }) { const loc = useLocale(); return loc.t("editor.comm." + k); }',
    ],
    [
      'indirect local const concatenation',
      'import { useLocale } from "../i18n"; export function Bad({ kind }: { kind: string }) { const { t } = useLocale(); const k = "prefix." + kind; return t(k); }',
    ],
    [
      'indirect local const in conditional branch',
      'import { translate as tr } from "../i18n"; export function bad(flag: boolean, kind: string) { const k = `prefix.${kind}`; return tr(flag ? "action.save" : k); }',
    ],
  ];
  for (const [label, sample] of badSamples) {
    expect(findDynamicTranslateKeyCalls(sample, 'Bad.tsx').length, label).toBe(1);
  }

  // Positive self-tests: unrelated receivers, static keys with param interpolation, and static locals MUST pass.
  const goodSamples = [
    [
      'shadowed destructuring',
      'const {t}=useLocale(); let k="save"; if(ok){ let {k}=src; k += kind; } t(k);',
    ],
    ['shadowed key', 'const {t}=useLocale(); let k="save"; if(ok){let k; k="x."+kind;} t(k)'],
    ['unrelated computed member', 'metrics["t"](`x.${kind}`)'],
    ['static destructured key', 'const {[`t`]:tr}=useLocale(); tr("action.save")'],
    [
      'unrelated receiver metrics.t(a + b)',
      'export const ok = (metrics: { t: (v: string) => string }, a: string, b: string) => metrics.t(a + b);',
    ],
    [
      'static key with interpolated param value',
      'export const Ok = (t: (k: string, p?: object) => string, count: number, k: string) => t("editor.testbench.secSendKey", { count, hex: `27 ${k}` });',
    ],
    [
      'static ternary branches',
      'import { useLocale } from "../i18n"; export function Ok({ ok }: { ok: boolean }) { const { t } = useLocale(); return t(ok ? "action.save" : "action.cancel"); }',
    ],
    [
      'static local const key',
      'import { translate as tr } from "../i18n"; export function ok() { const k = "action.save"; return tr(k); }',
    ],
  ];
  for (const [label, sample] of goodSamples) {
    expect(findDynamicTranslateKeyCalls(sample, 'Ok.tsx'), label).toEqual([]);
  }

  const labels = 'src/shared/ui/labels.ts';
  const original = readFileSync(labels, 'utf8');
  const guarded = 'i18n.exists(key) ? translate(key) : value';
  expect(original).toContain(guarded);
  expect(
    findDynamicTranslateKeyCalls(original.replace(guarded, 'translate(key)'), labels),
  ).toHaveLength(1);
  expect(
    findDynamicTranslateKeyCalls(original + '\ntranslate("other."+kind);', labels),
  ).toHaveLength(1);

  const tsFiles = readdirSync('src', { recursive: true }).filter((file) => /\.tsx?$/u.test(file));
  const violations = [];
  for (const file of tsFiles) {
    const normalized = `src/${file.replaceAll('\\', '/')}`;
    const hits = findDynamicTranslateKeyCalls(readFileSync(normalized, 'utf8'), normalized);
    violations.push(...hits);
  }
  expect(violations).toEqual([]);
});
