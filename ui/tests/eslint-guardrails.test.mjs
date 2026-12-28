import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, test } from 'vitest';
import {
  ALLOWED_INLINE_LAYOUT_VARS,
  LEGACY_UI_PRIMITIVE_ALLOWLIST,
  STRICT_BUTTON_IMPL_FILES,
} from '../eslint.config.mjs';

const UI_ROOT = resolve(import.meta.dirname, '..');
const eslint = new ESLint({ cwd: UI_ROOT });

async function lintSnippet(code, relPath) {
  const [result] = await eslint.lintText(code, { filePath: resolve(UI_ROOT, relPath) });
  return result.messages;
}

describe('ESLint flat config anti-drift guardrails', () => {
  test('legacy allowlist contains only real existing files with no duplicates or phantom paths', () => {
    expect(LEGACY_UI_PRIMITIVE_ALLOWLIST.length).toBeGreaterThan(0);
    expect(new Set(LEGACY_UI_PRIMITIVE_ALLOWLIST).size).toBe(LEGACY_UI_PRIMITIVE_ALLOWLIST.length);
    const missing = LEGACY_UI_PRIMITIVE_ALLOWLIST.filter(
      (rel) => !existsSync(resolve(UI_ROOT, rel)),
    );
    expect(missing).toEqual([]);
    expect(
      LEGACY_UI_PRIMITIVE_ALLOWLIST.filter((file) => file.startsWith('src/features/delivery/')),
    ).toEqual([]);
    expect(
      LEGACY_UI_PRIMITIVE_ALLOWLIST.filter((file) => file.startsWith('src/features/editing/')),
    ).toEqual([]);
    expect(
      LEGACY_UI_PRIMITIVE_ALLOWLIST.filter((file) => file.startsWith('src/features/settings/')),
    ).toEqual([]);
    for (const enrolledFile of [
      'src/features/views/CommFrameDetailPane.tsx',
      'src/features/views/CommFrameListPane.tsx',
      'src/features/views/CommSignalBitGrid.tsx',
      'src/features/views/CommunicationGatewayPanel.tsx',
      'src/features/views/CommunicationNmPanel.tsx',
      'src/features/views/CommunicationView.tsx',
      'src/features/views/GatewayAuthoringDialogs.tsx',
      'src/features/views/LinChannelPane.tsx',
      'src/features/views/LinChannelPickerDialog.tsx',
      'src/features/views/DiagnosticsView.tsx',
      'src/features/views/DiagnosticsAuthoringControls.tsx',
      'src/features/views/DiagnosticsCreateDialog.tsx',
      'src/features/views/DiagnosticsCreateFields.tsx',
      'src/features/views/DiagnosticsDeleteDialog.tsx',
      'src/features/views/DiagnosticsStoragePanels.tsx',
      'src/features/views/SchedulingView.tsx',
      'src/features/views/SchedulingTasksPanel.tsx',
      'src/features/views/PortAssemblyPanel.tsx',
      'src/features/views/AssemblyAuthoringDialogs.tsx',
      'src/features/views/TaskEventDialogs.tsx',
    ]) {
      expect(LEGACY_UI_PRIMITIVE_ALLOWLIST).not.toContain(enrolledFile);
    }
    expect(LEGACY_UI_PRIMITIVE_ALLOWLIST).not.toContain('src/main.tsx');
    expect(LEGACY_UI_PRIMITIVE_ALLOWLIST).not.toContain('src/shared/ui/Button.tsx');
    expect(LEGACY_UI_PRIMITIVE_ALLOWLIST).not.toContain('src/shared/ui/SelectField.tsx');
  });

  test('default-strict coverage catches brand-new feature, shared/ui, and root src/main.tsx files automatically', async () => {
    const sample = [
      'export function Fresh() {',
      '  return (',
      '    <div>',
      '      <select aria-label="x"><option>A</option></select>',
      '      <button type="button">Raw</button>',
      '      <div role="button" tabIndex={0}>Fake</div>',
      "      <span style={{ color: 'red' }}>Inline</span>",
      '    </div>',
      '  );',
      '}',
      '',
    ].join('\n');

    for (const target of [
      'src/features/project/SourceEntry.tsx',
      ...readdirSync(resolve(UI_ROOT, 'src/features/views'))
        .filter((name) =>
          /^(?:Testbench|Diagnostics|Scheduling|PortAssembly|AssemblyAuthoring|TaskEvent).*\.tsx$/.test(
            name,
          ),
        )
        .map((name) => 'src/features/views/' + name),
      'src/features/demo/NewFeature.tsx',
      'src/shared/ui/NewPrimitive.tsx',
      'src/shared/ui/Surfaces.tsx',
      'src/features/delivery/IntegrationDelivery.tsx',
      'src/main.tsx',
    ]) {
      const msgs = await lintSnippet(sample, target);
      const restricted = msgs.filter((m) => m.ruleId === 'no-restricted-syntax');
      expect(
        restricted.map((m) => m.message),
        target,
      ).toEqual([
        expect.stringContaining('SelectField'),
        expect.stringContaining('Button'),
        expect.stringContaining('Button'),
        expect.stringContaining('Visual inline style'),
      ]);
    }
  });

  test('legacy allowlist permits existing unmigrated feature files to keep legacy <button>, while still banning <select>', async () => {
    const legacyFile = 'src/app/CommandPalette.tsx';
    expect(LEGACY_UI_PRIMITIVE_ALLOWLIST).toContain(legacyFile);

    const legacyButton = await lintSnippet(
      'export function Legacy() { return <button type="button">Legacy</button>; }\n',
      legacyFile,
    );
    expect(legacyButton).toEqual([]);

    const legacySelect = await lintSnippet(
      'export function BadLegacy() { return <select aria-label="x"><option>A</option></select>; }\n',
      legacyFile,
    );
    expect(
      legacySelect.some(
        (m) => m.ruleId === 'no-restricted-syntax' && m.message.includes('SelectField'),
      ),
    ).toBe(true);
  });

  test('config override order: strict scope preserves global <select> ban alongside <button>, role="button", and visual style', async () => {
    const strictFile = 'src/shared/ui/SelectField.tsx';
    const violations = await lintSnippet(
      [
        "import React, { createElement } from 'react';",
        'export function BadStrict() {',
        '  return (',
        '    <div>',
        '      <select aria-label="bad"><option>1</option></select>',
        '      <button type="button">Raw</button>',
        '      <div role="button" tabIndex={0}>Fake</div>',
        "      <span style={{ color: 'red' }}>Inline</span>",
        "      {createElement('button', { role: 'button', style: { padding: 4 } }, 'CE')}",
        "      {React.createElement('select', null)}",
        '    </div>',
        '  );',
        '}',
        '',
      ].join('\n'),
      strictFile,
    );

    const messages = violations.map((m) => `${m.ruleId}:${m.message}`);
    expect(messages.some((m) => m.includes('Raw <select>') && m.includes('SelectField'))).toBe(
      true,
    );
    expect(
      messages.some((m) => m.includes("React.createElement('select'") && m.includes('SelectField')),
    ).toBe(true);
    expect(messages.some((m) => m.includes('Raw <button>') && m.includes('Button'))).toBe(true);
    expect(messages.some((m) => m.includes("createElement('button'") && m.includes('Button'))).toBe(
      true,
    );
    expect(messages.some((m) => m.includes('Fake role="button"') && m.includes('Button'))).toBe(
      true,
    );
    expect(messages.some((m) => m.includes('Visual inline style'))).toBe(true);
  });

  test('strict scope rejects static JSX spread props, quoted keys, unregistered CSS custom properties, and spread/dynamic styles', async () => {
    const strictFile = 'src/features/demo/NewStrict.tsx';
    const violations = await lintSnippet(
      [
        "import { createElement } from 'react';",
        "import type { CSSProperties } from 'react';",
        "const ext: CSSProperties = { color: 'red' };",
        "const dynKey = '--sneaky';",
        'export function Sneaky() {',
        '  return (',
        '    <div>',
        '      <div style={{ ...ext }} />',
        '      <div style={ext} />',
        '      <div style={ext as CSSProperties} />',
        "      <div style={{ [dynKey]: '1px' } as CSSProperties} />",
        "      <div style={{ 'background-color': 'red' } as CSSProperties} />",
        "      <div style={{ '--primary': '#fff' } as CSSProperties} />",
        "      <div {...{ role: 'button', style: { color: 'red' } }} />",
        "      <div {...{ 'role': 'button', 'style': { '--canvas': '#000' } as CSSProperties }} />",
        "      {createElement('div', { 'role': 'button', 'style': { color: 'red' } })}",
        "      {createElement('div', { style: { '--primary': '#fff' } as CSSProperties })}",
        '    </div>',
        '  );',
        '}',
        '',
      ].join('\n'),
      strictFile,
    );

    const restricted = violations.filter((m) => m.ruleId === 'no-restricted-syntax');
    expect(restricted).toHaveLength(13);
    expect(
      restricted.some((m) => m.message.includes('Unregistered or visual inline style key')),
    ).toBe(true);
    expect(restricted.some((m) => m.message.includes('JSX spread props'))).toBe(true);
  });

  test('strict scope allows registered layout CSS vars in both JSX and createElement without false positives', async () => {
    expect(ALLOWED_INLINE_LAYOUT_VARS).toContain('--comm-signals-ratio');
    expect(ALLOWED_INLINE_LAYOUT_VARS).toContain('--comm-spacer-height');
    expect(ALLOWED_INLINE_LAYOUT_VARS).toContain('--lin-slot-weight');
    expect(ALLOWED_INLINE_LAYOUT_VARS).toContain('--sched-tick-left');
    expect(ALLOWED_INLINE_LAYOUT_VARS).toContain('--vcv-gutter-ch');

    const valid = await lintSnippet(
      [
        "import { createElement } from 'react';",
        "import type { CSSProperties } from 'react';",
        "import { Button, SelectField } from '../shared/ui';",
        'export function ValidConsumer() {',
        '  return (',
        "    <div style={{ '--panel-tree-width': '240px', '--comm-signals-ratio': '0.5' } as CSSProperties}>",
        "      {createElement('div', { style: { '--comm-signals-ratio': 0.5 } as CSSProperties })}",
        '      <SelectField value="a" options={[{ value: "a", label: "A" }]} onValueChange={() => {}} ariaLabel="A" />',
        '      <Button variant="primary">Apply</Button>',
        '    </div>',
        '  );',
        '}',
        '',
      ].join('\n'),
      'src/features/demo/ValidNew.tsx',
    );

    expect(valid).toEqual([]);
  });

  test('rejects eslint-disable and inline rule-off bypass attempts in global, strict, and SchedulingTasksPanel scopes', async () => {
    // 1. Legacy file (still has noInlineConfig: true): targeting no-restricted-syntax or blanket disable is rejected.
    const legacyBypass = await lintSnippet(
      [
        '// eslint-disable-next-line no-restricted-syntax',
        'export const Bypass = () => <select aria-label="x" />;',
        '',
      ].join('\n'),
      'src/app/CommandPalette.tsx',
    );
    expect(legacyBypass.some((m) => m.ruleId === 'autra/no-guardrail-disable')).toBe(true);
    expect(legacyBypass.some((m) => m.ruleId === 'no-restricted-syntax' && m.severity === 2)).toBe(
      true,
    );

    // 2. Strict new file: blanket disable cannot suppress raw <button>.
    const strictBypass = await lintSnippet(
      [
        '/* eslint-disable */',
        'export const StrictBypass = () => <button type="button">Nope</button>;',
        '',
      ].join('\n'),
      'src/features/demo/StrictBypass.tsx',
    );
    expect(
      strictBypass.some(
        (m) =>
          m.ruleId === 'no-restricted-syntax' && m.severity === 2 && m.message.includes('Button'),
      ),
    ).toBe(true);
    expect(strictBypass.some((m) => m.ruleId === 'autra/no-guardrail-disable')).toBe(true);

    // 3. SchedulingTasksPanel.tsx is now fully enrolled under strict noInlineConfig: true
    //    with zero inline eslint-disable waivers (including react-hooks/exhaustive-deps).
    const schedPath = 'src/features/views/SchedulingTasksPanel.tsx';
    const schedInlineDisable = await lintSnippet(
      [
        "import { useEffect } from 'react';",
        'export function BadSchedInline({ id }: { id: string }) {',
        '  useEffect(() => {',
        '    void id;',
        '    // eslint-disable-next-line react-hooks/exhaustive-deps',
        '  }, []);',
        '  return <div />;',
        '}',
        '',
      ].join('\n'),
      schedPath,
    );
    expect(schedInlineDisable.some((m) => m.message.includes('noInlineConfig'))).toBe(true);

    const schedRuleOff = await lintSnippet(
      [
        '/* eslint no-restricted-syntax: "off" */',
        'export const BadSched = () => <select aria-label="x" />;',
        '',
      ].join('\n'),
      schedPath,
    );
    expect(
      schedRuleOff.some(
        (m) =>
          m.ruleId === 'no-restricted-syntax' &&
          m.severity === 2 &&
          m.message.includes('SelectField'),
      ),
    ).toBe(true);

    const schedFileDisable = await lintSnippet(
      [
        '/* eslint-disable */',
        'export const BadSched2 = () => <select aria-label="x" />;',
        '',
      ].join('\n'),
      schedPath,
    );
    expect(
      schedFileDisable.some((m) => m.ruleId === 'autra/no-guardrail-disable' && m.severity === 2),
    ).toBe(true);
    expect(
      schedFileDisable.some(
        (m) =>
          m.ruleId === 'no-restricted-syntax' &&
          m.severity === 2 &&
          m.message.includes('SelectField'),
      ),
    ).toBe(true);
  });

  test('Button.tsx implementation scope allows native <button> while still enforcing <select>, role="button", and inline style bans', async () => {
    const implFile = STRICT_BUTTON_IMPL_FILES[0];
    const okButton = await lintSnippet(
      'export function Primitive() { return <button type="button" className="autra-btn">OK</button>; }\n',
      implFile,
    );
    expect(okButton).toEqual([]);

    const badImpl = await lintSnippet(
      'export function BadImpl() { return <div role="button" style={{ color: "red" }}><select /></div>; }\n',
      implFile,
    );
    const restricted = badImpl.filter((m) => m.ruleId === 'no-restricted-syntax');
    expect(restricted).toHaveLength(3);
  });
});
