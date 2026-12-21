// Mechanical drift guard: every UI command, button, dialog, field, tab, and
// aria-label literal referenced by tests/desktop/ must exist in ui/src/i18n/.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { actionResources } from '../../../ui/src/i18n/actions.ts';
import { controllerResources } from '../../../ui/src/i18n/controller.ts';
import { editorResources } from '../../../ui/src/i18n/editors.ts';
import { shellResources } from '../../../ui/src/i18n/shell.ts';
import { workflowResources } from '../../../ui/src/i18n/workflow.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const backendResources = JSON.parse(
  readFileSync(path.join(repoRoot, 'core/src/messages.json'), 'utf8'),
);

const allTranslations = new Set(
  [
    actionResources,
    controllerResources,
    editorResources,
    shellResources,
    workflowResources,
    backendResources,
  ].flatMap((resource) => [...Object.values(resource['zh-CN']), ...Object.values(resource.en)]),
);

function isKnownUiText(value) {
  if (allTranslations.has(value)) return true;
  // Composite "activity · status" labels rendered by ToolWindows (e.g. "受管失败验证 · 失败").
  if (value.includes(' · ')) {
    const parts = value.split(' · ');
    if (parts.length === 2 && parts.every((part) => allTranslations.has(part))) return true;
  }
  return false;
}

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function extractUiLabels(filePath) {
  const raw = readFileSync(filePath, 'utf8');
  const source = stripComments(raw);
  const found = [];

  const patterns = [
    { kind: 'menu', regex: /\bmenu\(\s*(['"])([^'"\n]+)\1/g },
    { kind: 'click', regex: /\bclick\(\s*(['"])([^'"\n]+)\1/g },
    { kind: 'dialogNamed', regex: /\bdialogNamed\(\s*(['"])([^'"\n]+)\1/g },
    { kind: 'field', regex: /\bfield\(\s*(['"])([^'"\n]+)\1/g },
    { kind: 'label', regex: /\blabel\(\s*(['"])([^'"\n]+)\1/g },
    { kind: 'configurationView', regex: /\bconfigurationView\(\s*(['"])([^'"\n]+)\1/g },
    { kind: 'clipboard-action', regex: /\bclipboard\([^,\n]+,\s*[^,\n]+,\s*(['"])([^'"\n]+)\1/g },
    { kind: 'clipboard-default', regex: /\baction\s*=\s*(['"])([^'"\n]+)\1/g },
    { kind: 'aria-label', regex: /\[aria-label="([^"+\n]+)"\]/g },
    { kind: 'aria-label-json', regex: /aria-label="\s*\+\s*json\(\s*(['"])([^'"\n]+)\1\s*\)/g },
    { kind: 'text-equality', regex: /\.textContent\??\.trim\(\)\s*===\s*(['"])([^'"\n]+)\1/g },
    { kind: 'aria-default', regex: /\bariaLabel\s*=\s*(['"])([^'"\n]+)\1/g },
    {
      kind: 'settings-field-pair',
      regex: /\[\s*'(?:compiler|objdump|git|python)'\s*,\s*(['"])([^'"\n]+)\1\s*\]/g,
    },
  ];

  for (const { kind, regex } of patterns) {
    for (const match of source.matchAll(regex)) {
      const text = match[2] ?? match[1];
      found.push({
        file: path.relative(repoRoot, filePath).replaceAll('\\', '/'),
        line: lineNumberAt(source, match.index),
        kind,
        text,
      });
    }
  }
  return found;
}

function desktopTestFiles() {
  const desktopDir = path.join(repoRoot, 'tests/desktop');
  const supportDir = path.join(desktopDir, 'support');
  return [
    ...readdirSync(desktopDir)
      .filter((name) => name.endsWith('.test.mjs'))
      .sort()
      .map((name) => path.join(desktopDir, name)),
    ...['workbench.mjs', 'readiness.mjs'].map((name) => path.join(supportDir, name)),
  ];
}

test('every UI command, button, dialog, field, and aria-label in tests/desktop exists in ui/src/i18n', () => {
  const files = desktopTestFiles();
  assert(files.length >= 6, 'Expected desktop test and support files');

  const refs = files.flatMap(extractUiLabels);
  assert(refs.length >= 30, `Expected substantial UI label coverage, found ${refs.length}`);

  const missing = refs.filter((ref) => !isKnownUiText(ref.text));
  assert.deepEqual(
    missing,
    [],
    `Stale UI labels in tests/desktop not found in ui/src/i18n:\n${missing
      .map((ref) => `  - ${ref.file}:${ref.line} (${ref.kind}): ${JSON.stringify(ref.text)}`)
      .join('\n')}`,
  );
});

test('desktop readiness unit tests reference current ellipsis-free UI labels', () => {
  const readinessTest = path.join(repoRoot, 'tests/desktop/unit/readiness.test.mjs');
  const source = stripComments(readFileSync(readinessTest, 'utf8'));
  for (const match of source.matchAll(/\bmakeButton\(\s*(['"])([^'"\n]+)\1/g)) {
    const label = match[2];
    if (label === '接纳扩展定义' || label.endsWith('…')) {
      assert.equal(
        isKnownUiText(label),
        true,
        `Stale readiness unit label at line ${lineNumberAt(source, match.index)}: ${label}`,
      );
    }
  }
});
