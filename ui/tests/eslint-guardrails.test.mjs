import { resolve } from 'node:path';
import { ESLint } from 'eslint';
import { describe, expect, test } from 'vitest';
import { STRICT_BUTTON_IMPL_FILES, STRICT_UI_PRIMITIVE_FILES } from '../eslint.config.mjs';

const UI_ROOT = resolve(import.meta.dirname, '..');
const eslint = new ESLint({ cwd: UI_ROOT });

async function lintSnippet(code, relPath) {
  const [result] = await eslint.lintText(code, { filePath: resolve(UI_ROOT, relPath) });
  return result.messages;
}

describe('ESLint flat config anti-drift guardrails', () => {
  test('global scope bans raw <select> and createElement("select") pointing to SelectField', async () => {
    const badJsx = await lintSnippet(
      'export function Demo() { return <select aria-label="x"><option>A</option></select>; }\n',
      'src/features/demo/Example.tsx',
    );
    expect(
      badJsx.some((m) => m.ruleId === 'no-restricted-syntax' && m.message.includes('SelectField')),
    ).toBe(true);

    const badCreate = await lintSnippet(
      "import { createElement } from 'react';\nexport const X = () => createElement('select', null);\n",
      'src/app/Example.tsx',
    );
    expect(
      badCreate.some(
        (m) => m.ruleId === 'no-restricted-syntax' && m.message.includes('SelectField'),
      ),
    ).toBe(true);

    // Unmigrated feature files may still use legacy <button> until Wave 2/3 enrollment.
    const legacyButton = await lintSnippet(
      'export function Legacy() { return <button type="button">Legacy</button>; }\n',
      'src/features/demo/Legacy.tsx',
    );
    expect(legacyButton).toEqual([]);
  });

  test('config override order: strict scope preserves global <select> ban alongside <button>, role="button", and visual style', async () => {
    const strictFile = STRICT_UI_PRIMITIVE_FILES[0];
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

  test('strict scope rejects spread props, dynamic style objects, computed keys, and non-custom-property literal keys', async () => {
    const strictFile = STRICT_UI_PRIMITIVE_FILES[0];
    const spreadAndDynamic = await lintSnippet(
      [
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
        '    </div>',
        '  );',
        '}',
        '',
      ].join('\n'),
      strictFile,
    );

    const restricted = spreadAndDynamic.filter((m) => m.ruleId === 'no-restricted-syntax');
    expect(restricted).toHaveLength(5);
  });

  test('strict scope allows static CSS custom property layout vars and valid shared/ui primitives', async () => {
    const strictFile = STRICT_UI_PRIMITIVE_FILES[0];
    const valid = await lintSnippet(
      [
        "import type { CSSProperties } from 'react';",
        "import { Button, SelectField } from './index';",
        'export function ValidConsumer() {',
        '  return (',
        "    <div style={{ '--panel-width': '240px', '--comm-signals-ratio': '0.5' } as CSSProperties}>",
        '      <SelectField value="a" options={[{ value: "a", label: "A" }]} onValueChange={() => {}} ariaLabel="A" />',
        '      <Button variant="primary">Apply</Button>',
        '    </div>',
        '  );',
        '}',
        '',
      ].join('\n'),
      strictFile,
    );

    expect(valid).toEqual([]);
  });

  test('rejects eslint-disable bypass attempts in both global and strict scopes', async () => {
    // Global scope: targeting no-restricted-syntax or blanket eslint-disable is rejected by autra/no-guardrail-disable.
    const globalDisable = await lintSnippet(
      [
        '// eslint-disable-next-line no-restricted-syntax',
        'export const Bypass = () => <select aria-label="x" />;',
        '',
      ].join('\n'),
      'src/features/demo/Bypass.tsx',
    );
    expect(globalDisable.some((m) => m.ruleId === 'autra/no-guardrail-disable')).toBe(true);

    const blanketDisable = await lintSnippet(
      ['/* eslint-disable */', 'export const Blanket = () => <select aria-label="x" />;', ''].join(
        '\n',
      ),
      'src/features/demo/Blanket.tsx',
    );
    expect(blanketDisable.some((m) => m.ruleId === 'autra/no-guardrail-disable')).toBe(true);

    // Strict scope: noInlineConfig ensures eslint-disable has zero effect AND no-restricted-syntax still fires at severity 2.
    const strictBypass = await lintSnippet(
      [
        '// eslint-disable-next-line no-restricted-syntax',
        'export const StrictBypass = () => <button type="button">Nope</button>;',
        '',
      ].join('\n'),
      STRICT_UI_PRIMITIVE_FILES[0],
    );
    expect(
      strictBypass.some(
        (m) =>
          m.ruleId === 'no-restricted-syntax' && m.severity === 2 && m.message.includes('Button'),
      ),
    ).toBe(true);
    expect(strictBypass.some((m) => m.ruleId === 'autra/no-guardrail-disable')).toBe(true);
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
