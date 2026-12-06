import { spawnSync } from 'node:child_process';
import console from 'node:console';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const uiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(uiDir, '..');
const committed = path.join(uiDir, 'src', 'ipc', 'bindings.ts');
const prettier = path.join(uiDir, 'node_modules', 'prettier', 'bin', 'prettier.cjs');
const prettierConfig = path.join(uiDir, '.prettierrc.json');
const writeMode = process.argv.includes('--write');
const tempPath = path.join(os.tmpdir(), `autsaro-ipc-${process.pid}.ts`);

function run(command, args, options) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

try {
  run(
    'cargo',
    [
      'test',
      '--locked',
      '--profile',
      'dev',
      '-p',
      'autosar-config-desktop',
      '--lib',
      'ipc::export_ipc_bindings',
      '--',
      '--ignored',
      '--exact',
    ],
    {
      cwd: repoRoot,
      env: { ...process.env, AUTOSAR_IPC_BINDINGS_OUT: tempPath },
    },
  );
  if (!fs.existsSync(tempPath)) {
    throw new Error(`Rust IPC export did not write ${tempPath}`);
  }

  run(process.execPath, [prettier, '--config', prettierConfig, '--write', tempPath], {
    cwd: uiDir,
  });

  const generated = fs.readFileSync(tempPath);
  if (writeMode) {
    fs.writeFileSync(committed, generated);
  } else {
    const existing = fs.readFileSync(committed);
    if (!existing.equals(generated)) {
      console.error(`${committed} differs from Rust; run npm run ipc:generate --prefix ui`);
      process.exit(1);
    }
  }
} finally {
  fs.rmSync(tempPath, { force: true });
}
