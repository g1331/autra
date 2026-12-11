// One isolated native application session per test file, driven through the
// official tauri-driver WebDriver intermediary. Linux isolates itself on a
// private Xvfb display and D-Bus; Windows relies on a dedicated runner or VM.
import assert from 'node:assert/strict';
import { WebDriver, evaluateInPage } from './webdriver.mjs';
import { startEvidence } from './evidence.mjs';
import { execFile, spawn, spawnSync } from 'node:child_process';
import {
  access,
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const platform = { linux: 'linux', win32: 'windows' }[process.platform];

// A record can span pipe chunks. Consume each stream in order and finish its
// writes before accepting the session's captured evidence.
export function captureDriverOutput(driver, directory, onStderr = () => {}) {
  return Promise.all(
    ['stdout', 'stderr'].map(async (channel) => {
      let failure = null;
      const output = path.join(directory, `driver.${channel}.log`);
      const rememberFailure = (error) => {
        // Descriptor write errors can omit path, notably on Windows. The
        // collector owns this destination; retain the OS error as the cause.
        failure ??= Object.assign(
          new Error(`Driver ${channel} output capture failed: ${output}`, {
            cause: error,
          }),
          { path: output, code: error?.code },
        );
      };
      try {
        for await (const chunk of driver[channel]) {
          if (channel === 'stderr') onStderr(chunk);
          try {
            await appendFile(output, chunk);
          } catch (error) {
            rememberFailure(error);
          }
        }
      } catch (error) {
        rememberFailure(error);
      }
      return failure;
    }),
  );
}
// Let Ctrl-C and CI cancellation run the 'exit' cleanup registered by launch().
for (const [signal, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
])
  process.once(signal, () => process.exit(code));

// Execution tools are declared to the application only through its settings UI.
export const EXECUTION_VARIABLES = [
  'AUTOSAR_CC',
  'AUTOSAR_OBJDUMP',
  'AUTOSAR_NM',
  'AUTOSAR_GIT',
  'AUTOSAR_PYTHON',
];
const DEVELOPMENT_VARIABLES = [
  'VIRTUAL_ENV',
  'PYTHONPATH',
  'PYTHONHOME',
  'NODE_OPTIONS',
  'ECU_OWNER_SOCKET',
  'ECU_OWNER_TOKEN',
  'ECU_OWNER_SCOPE',
  'GTK_THEME',
  'WAYLAND_DISPLAY',
];

async function tool(name) {
  for (const directory of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean))
    for (const suffix of platform === 'windows' ? ['.exe', ''] : ['']) {
      const candidate = path.join(directory, name + suffix);
      try {
        await access(candidate);
        return candidate;
      } catch {
        // Keep searching PATH.
      }
    }
  throw new Error(`Required desktop test tool is missing from PATH: ${name}`);
}

// Keep both sockets bound until both numbers are selected, so a session cannot
// accidentally give tauri-driver and its native driver the same port.
async function driverPorts() {
  const servers = [];
  try {
    for (let index = 0; index < 2; index += 1) {
      const server = createServer();
      servers.push(server);
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
    }
    return servers.map((server) => server.address().port);
  } finally {
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  }
}

export async function until(probe, description, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

// Start a child and resolve with the first stdout line it prints.
function started(command, args, options, description) {
  const child = spawn(command, args, {
    ...options,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => (stderr += chunk));
  const line = new Promise((resolve, reject) => {
    let stdout = '';
    const timer = setTimeout(
      () => reject(new Error(`${description} did not start: ${stderr}`)),
      15000,
    );
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.includes('\n')) {
        clearTimeout(timer);
        resolve(stdout.split('\n')[0].trim());
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`${description} exited with ${code}: ${stderr}`));
    });
  });
  return { child, line };
}

function stopped(child) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    child.once('exit', resolve);
    child.kill();
  });
}

function windowsGuard() {
  const dedicated =
    process.env.GITHUB_ACTIONS === 'true' ||
    os.userInfo().username === 'WDAGUtilityAccount' ||
    process.env.AUTOSAR_DESKTOP_DEDICATED_SESSION === '1';
  if (!dedicated)
    throw new Error(
      'Windows desktop tests run only in a dedicated session (GitHub-hosted runner, Windows Sandbox, ' +
        'or a VM with AUTOSAR_DESKTOP_DEDICATED_SESSION=1); they never use your active desktop.',
    );
}

async function powershell(script) {
  const { stdout } = await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { maxBuffer: 64 * 1024 * 1024, windowsHide: true },
  );
  return stdout;
}

async function processes() {
  const listed = [];
  if (platform === 'windows') {
    const items = JSON.parse(
      await powershell(
        '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ' +
          'Select-Object ProcessId,ParentProcessId,Name,CommandLine,WorkingSetSize,PrivatePageCount,' +
          '@{n="Created";e={if ($_.CreationDate) { $_.CreationDate.ToFileTimeUtc() }}} | ConvertTo-Json -Compress',
      ),
    );
    for (const item of items)
      listed.push({
        pid: item.ProcessId,
        parent: item.ParentProcessId,
        name: item.Name,
        command: item.CommandLine,
        identity: String(item.Created),
        workingSet: item.WorkingSetSize,
        privateBytes: item.PrivatePageCount,
      });
  } else {
    for (const entry of await readdir('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      try {
        const status = await readFile(`/proc/${entry}/status`, 'utf8');
        const fields = Object.fromEntries(
          status
            .split('\n')
            .map((line) => line.split(/:\s*/, 2))
            .filter((pair) => pair.length === 2),
        );
        const stat = (await readFile(`/proc/${entry}/stat`, 'utf8')).split(') ')[1].split(' ');
        listed.push({
          pid: Number(entry),
          parent: Number(fields.PPid),
          name: fields.Name,
          command: (await readFile(`/proc/${entry}/cmdline`, 'utf8')).replaceAll('\0', ' ').trim(),
          identity: stat[19],
          state: fields.State,
          VmRSS: Number.parseInt(fields.VmRSS ?? '0', 10) * 1024,
          VmHWM: Number.parseInt(fields.VmHWM ?? '0', 10) * 1024,
        });
      } catch {
        // The process exited during the scan.
      }
    }
  }
  return listed;
}

async function hostEvidence() {
  const listed = await processes();
  return {
    at: Date.now(),
    uptime: platform === 'linux' ? (await run('uptime', [])).stdout.trim() : os.uptime(),
    cpus: os.availableParallelism(),
    freeMemory: os.freemem(),
    desktopProcesses: listed.filter((item) =>
      /tauri-driver|WebKit|autosar-config|Xvfb|msedge|cargo|rustc/i.test(item.name),
    ),
  };
}

// Processes below the driver: native WebDriver, application and WebView.
export async function processTree(root) {
  return descendants(await processes(), root);
}

// Windows keeps a child's ParentProcessId after the parent exits, so a later
// process reusing that PID is not its parent: a child must not predate it.
export function descendants(listed, root) {
  const created = (item) => (/^\d+$/.test(item.identity) ? BigInt(item.identity) : undefined);
  const owned = new Map();
  const start = created(listed.find((item) => item.pid === root) ?? {});
  if (start !== undefined) owned.set(root, start);
  for (let grew = true; grew;) {
    grew = false;
    for (const item of listed) {
      const time = created(item);
      if (owned.has(item.parent) && !owned.has(item.pid) && time >= owned.get(item.parent)) {
        owned.set(item.pid, time);
        grew = true;
      }
    }
  }
  return listed.filter((item) => owned.has(item.pid));
}

async function privateDisplay(scratch, environment) {
  const children = [];
  let bus;
  const cleanup = async () => {
    await Promise.all(children.map(stopped));
    if (bus) await rm(bus, { recursive: true, force: true });
  };
  try {
    const xvfb = started(
      await tool('Xvfb'),
      ['-displayfd', '1', '-screen', '0', '1440x1200x24', '-nolisten', 'tcp', '-nolisten', 'unix'],
      { env: environment },
      'Private Xvfb',
    );
    children.push(xvfb.child);
    environment.DISPLAY = `:${await xvfb.line}`;
    // Only owner connections and no service activation: nothing reaches the
    // user's session bus, and nothing outlives this daemon.
    // Unix socket addresses are bounded independently of result-path length.
    bus = await mkdtemp(path.join(os.tmpdir(), 'autosar-bus-'));
    const busConfig = path.join(scratch, 'dbus.conf');
    await writeFile(
      busConfig,
      `<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:path=${path.join(bus, 'bus.sock')}</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*"/>
    <allow receive_sender="*"/>
    <allow own="*"/>
    <deny send_destination="org.freedesktop.DBus" send_interface="org.freedesktop.DBus" send_member="StartServiceByName"/>
  </policy>
</busconfig>
`,
    );
    const dbus = started(
      await tool('dbus-daemon'),
      ['--nofork', '--nosyslog', `--config-file=${busConfig}`, '--print-address=1'],
      { env: environment },
      'Private D-Bus',
    );
    children.push(dbus.child);
    environment.DBUS_SESSION_BUS_ADDRESS = await dbus.line;
    const settings = path.join(scratch, 'xsettings.conf');
    const media = async (scheme, reduceMotion) => {
      await writeFile(
        settings,
        `Net/ThemeName "${scheme === 'dark' ? 'Adwaita-dark' : 'Adwaita'}"\nGtk/EnableAnimations ${reduceMotion ? 0 : 1}\n`,
      );
    };
    await media('light', false);
    const xsettings = spawn(await tool('xsettingsd'), ['--config', settings], {
      env: environment,
      stdio: 'ignore',
    });
    children.push(xsettings);
    return {
      children,
      busDirectory: bus,
      cleanup,
      async media(scheme, reduceMotion) {
        await media(scheme, reduceMotion);
        xsettings.kill('SIGHUP');
        return {
          scheme,
          reduceMotion,
          scope: 'private-xvfb-xsettings',
          display: environment.DISPLAY,
        };
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

/**
 * Launch the application named by AUTOSAR_DESKTOP_APP in a private session.
 * Results (screenshots, IPC log) go to AUTOSAR_DESKTOP_RESULTS or the system
 * temporary directory.
 */
export async function launch(name, { delayOperations = false, requestEvidence = false } = {}) {
  if (!platform)
    throw new Error(`tauri-driver supports Linux and Windows desktops, not ${process.platform}`);
  if (platform === 'windows') windowsGuard();
  const application = process.env.AUTOSAR_DESKTOP_APP;
  assert(
    application && path.isAbsolute(application),
    'Set AUTOSAR_DESKTOP_APP to the absolute path of a native-webdriver build',
  );
  await access(application);
  const results = process.env.AUTOSAR_DESKTOP_RESULTS ?? os.tmpdir();
  await mkdir(results, { recursive: true });
  const scratch = await mkdtemp(path.join(path.resolve(results), `${name}-`));
  await writeFile(
    path.join(scratch, 'host-start.json'),
    JSON.stringify(await hostEvidence(), null, 2),
  );
  for (const directory of [
    'app-config',
    'app-local',
    'app-home',
    'app-temp',
    'app-path',
    'config',
    'data',
    'cache',
    'projects',
    'deliveries',
  ])
    await mkdir(path.join(scratch, directory));
  // The Windows shell roots every chooser at %USERPROFILE%\Desktop and reports
  // a missing one in an extra "location is unavailable" dialog.
  if (platform === 'windows') await mkdir(path.join(scratch, 'app-home', 'Desktop'));
  const environment = { ...process.env };
  for (const variable of Object.keys(environment))
    if (
      EXECUTION_VARIABLES.includes(variable) ||
      DEVELOPMENT_VARIABLES.includes(variable) ||
      /^(UV|CARGO|RUSTUP|NPM_CONFIG|AUTOSAR_VERIFY_DELAY)_/i.test(variable)
    )
      delete environment[variable];
  Object.assign(environment, {
    AUTOSAR_CONFIG_DIR: path.join(scratch, 'app-config'),
    APPDATA: path.join(scratch, 'app-config'),
    LOCALAPPDATA: path.join(scratch, 'app-local'),
    XDG_CONFIG_HOME: path.join(scratch, 'config'),
    XDG_DATA_HOME: path.join(scratch, 'data'),
    XDG_CACHE_HOME: path.join(scratch, 'cache'),
    HOME: path.join(scratch, 'app-home'),
    USERPROFILE: path.join(scratch, 'app-home'),
    TEMP: path.join(scratch, 'app-temp'),
    TMP: path.join(scratch, 'app-temp'),
    TMPDIR: path.join(scratch, 'app-temp'),
    PATH: path.join(scratch, 'app-path'),
    NO_AT_BRIDGE: '1',
  });
  // Only cancellation scenarios need injected latency. Repeated opens and
  // snapshot builds in the other files must not pay for this test control.
  for (const [action, delay] of delayOperations
    ? [
        ['SOURCE_READ', 500],
        ['SNAPSHOT_BUILD', 250],
        ['SCHEMA_CHECK', 100],
        ['SOURCE_SCAN', 250],
        ['DEFINITION_READ', 100],
      ]
    : [])
    environment[`AUTOSAR_VERIFY_DELAY_${action}_MS`] = String(delay);

  const children = [];
  let display;
  let driverProcess;
  let abandon;
  let session;
  let client;
  let evidence;
  let outputCapture = Promise.resolve([]);
  try {
    let nativeDriver;
    if (platform === 'linux') {
      environment.GDK_BACKEND = 'x11';
      environment.WEBKIT_DISABLE_DMABUF_RENDERER = '1';
      display = await privateDisplay(scratch, environment);
      children.push(...display.children);
      nativeDriver = await tool('WebKitWebDriver');
    } else {
      nativeDriver = await tool('msedgedriver');
      await writeFile(
        path.join(scratch, 'windows-versions.json'),
        JSON.stringify(
          {
            driver: (await run(nativeDriver, ['--version'])).stdout.trim(),
            webview2: await powershell(
              "(Get-ItemProperty 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}').pv",
            ),
          },
          null,
          2,
        ),
      );
    }
    const [port, nativePort] = await driverPorts();
    if (platform === 'linux' && requestEvidence)
      evidence = await startEvidence(scratch, { port, nativePort }, () =>
        processTree(driverProcess.pid),
      );
    driverProcess = spawn(
      await tool('tauri-driver'),
      [
        '--port',
        String(port),
        '--native-port',
        String(nativePort),
        '--native-driver',
        nativeDriver,
      ],
      {
        env: environment,
        detached: platform === 'linux',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    // An interrupted run never reaches close(); end the whole session with it.
    abandon = () => {
      if (platform === 'linux') {
        try {
          process.kill(-driverProcess.pid, 'SIGKILL');
        } catch {
          // Already gone.
        }
      } else spawnSync('taskkill', ['/PID', String(driverProcess.pid), '/T', '/F']);
      for (const child of children) child.kill('SIGKILL');
      if (display) rmSync(display.busDirectory, { recursive: true, force: true });
    };
    process.once('exit', abandon);
    await writeFile(
      path.join(scratch, 'session.json'),
      JSON.stringify(
        {
          driverPid: driverProcess.pid,
          port,
          nativePort,
          display: environment.DISPLAY,
          busDirectory: display?.busDirectory,
          config: environment.AUTOSAR_CONFIG_DIR,
          data: environment.XDG_DATA_HOME,
          cache: environment.XDG_CACHE_HOME,
        },
        null,
        2,
      ),
    );
    let driverLog = '';
    outputCapture = captureDriverOutput(driverProcess, scratch, (chunk) => {
      driverLog += chunk;
    });
    client = new WebDriver(
      `http://127.0.0.1:${port}`,
      path.join(scratch, 'webdriver.jsonl'),
      evidence,
    );
    await until(async () => {
      try {
        return (await fetch(`${client.base}/status`)).ok;
      } catch {
        if (driverProcess.exitCode !== null) throw new Error(`tauri-driver exited: ${driverLog}`);
        return false;
      }
    }, 'tauri-driver');
    session = (
      await client.request('POST', '/session', {
        capabilities: { alwaysMatch: { 'tauri:options': { application } } },
      })
    ).sessionId;
    await client.request('POST', `/session/${session}/timeouts`, {
      script: 300000,
      pageLoad: 300000,
    });
    await evidence?.attach();
  } catch (error) {
    const evidenceError = await evidence?.close().then(
      () => undefined,
      (error) => error,
    );
    if (abandon) {
      process.off('exit', abandon);
      abandon();
    }
    await Promise.all([driverProcess].filter(Boolean).map(stopped));
    await display?.cleanup();
    const outputErrors = [...(await outputCapture), evidenceError].filter(Boolean);
    if (outputErrors.length)
      throw new AggregateError(
        [error, ...outputErrors],
        'Native startup failed and driver output capture was incomplete',
      );
    throw error;
  }
  const route = (suffix) => `/session/${session}${suffix}`;
  const pressed = {
    F5: '\uE035',
    Escape: '',
    Tab: '',
    Home: '\uE011',
    End: '\uE010',
    ArrowDown: '',
    ArrowUp: '',
    ArrowLeft: '',
    ArrowRight: '',
    Enter: '',
  };
  const held = { alt: '', ctrl: '', meta: '', shift: '' };
  let nextEvaluation = 0;
  return {
    platform,
    scratch,
    // The navigation command owns unloading the old frame and waiting for load.
    async refresh() {
      return client.refresh(route(''));
    },
    async evaluate(expression, fnArgs = null) {
      const id = ++nextEvaluation;
      const encoded = await client.request('POST', route('/execute/async'), {
        script: `/*autosar-evaluation:${id}*/return (${evaluateInPage.toString()})(arguments[0], arguments[1], arguments[arguments.length - 1], arguments[2], arguments[3]);`,
        args: [
          evidence ? `/*autosar-evaluation:${id}*/\n${expression}` : expression,
          id,
          evidence?.endpoint,
          fnArgs,
        ],
      });
      const result = JSON.parse(encoded);
      if (result.error) throw new Error(result.error);
      return result.value;
    },
    // Let the driver synchronize navigation without a user async callback;
    // execute/sync also awaits the diagnostic sampler's returned Promise.
    async evaluateReadiness(expression) {
      return client.request('POST', route('/execute/sync'), {
        script: 'return (0, eval)(arguments[0]);',
        args: [expression],
      });
    },
    async diagnoseStartup(error) {
      const evidence = { at: Date.now(), error: String(error) };
      evidence.processes = await processTree(driverProcess.pid).catch(String);
      evidence.context = await client
        .request('POST', route('/execute/sync'), {
          script:
            'return {url: location.href, readyState: document.readyState, timeOrigin: performance.timeOrigin, native: Boolean(window.__TAURI_INTERNALS__), buttons: document.querySelectorAll("button").length, text: document.body?.innerText};',
          args: [],
        })
        .catch(String);
      await writeFile(
        path.join(scratch, 'startup-failure.json'),
        JSON.stringify(evidence, null, 2),
      );
    },
    async screenshot(file) {
      const image = await client.request('GET', route('/screenshot'));
      await writeFile(path.join(scratch, file), Buffer.from(image, 'base64'));
    },
    async resize(width, height) {
      return client.request('POST', route('/window/rect'), { width, height });
    },
    async key(value, modifiers = {}) {
      const codes = Object.entries(held)
        .filter(([modifier]) => modifiers[modifier])
        .map(([, code]) => code);
      const code = pressed[value] ?? value;
      await client.request('POST', route('/actions'), {
        actions: [
          {
            type: 'key',
            id: 'keyboard',
            actions: [
              ...codes.map((item) => ({ type: 'keyDown', value: item })),
              { type: 'keyDown', value: code },
              { type: 'keyUp', value: code },
              ...codes.reverse().map((item) => ({ type: 'keyUp', value: item })),
            ],
          },
        ],
      });
      await client.request('DELETE', route('/actions'));
    },
    async sendWindowsKey(value, { ctrl = false, shift = false } = {}) {
      // EdgeDriver sends keys inside the webview. Exercise the browser
      // accelerator boundary with OS input in the isolated Windows session.
      const owned = await processTree(driverProcess.pid);
      const app = owned.find(
        (process) => process.name.toLowerCase() === path.basename(application).toLowerCase(),
      );
      assert(app, 'Desktop application must be owned by the test driver');
      const appPids = descendants(owned, app.pid).map((process) => process.pid);
      const virtualKey =
        { Escape: 0x1b, F5: 0x74 }[value] ??
        (/^[a-z]$/.test(value) ? value.toUpperCase().charCodeAt(0) : undefined);
      assert(virtualKey, `Unsupported native test key: ${value}`);
      const modifiers = [...(ctrl ? [0x11] : []), ...(shift ? [0x10] : [])];
      const keys = [...modifiers, virtualKey];
      const sequence = [...keys, ...keys.toReversed().map((key) => -key)];
      await powershell(`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class NativeDesktopInput {
    [StructLayout(LayoutKind.Sequential)]
    struct Mouse { public int X, Y; public uint Data, Flags, Time; public UIntPtr Extra; }

    [StructLayout(LayoutKind.Sequential)]
    struct Key { public ushort Vk, Scan; public uint Flags, Time; public UIntPtr Extra; }

    [StructLayout(LayoutKind.Explicit)]
    struct InputData {
        [FieldOffset(0)] public Mouse Mouse;
        [FieldOffset(0)] public Key Key;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct Input { public uint Type; public InputData Data; }

    [DllImport("user32.dll", EntryPoint = "MapVirtualKeyW")]
    static extern uint MapVirtualKey(uint key, uint mode);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern int GetWindowText(IntPtr window, StringBuilder text, int capacity);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr window);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll", SetLastError = true)]
    static extern uint SendInput(uint count, Input[] input, int size);

    public static IntPtr FindTarget(uint appPid) {
        try {
            using (var app = Process.GetProcessById((int)appPid)) {
                var window = app.MainWindowHandle;
                uint ownerPid;
                return IsWindowVisible(window) && GetWindowThreadProcessId(window, out ownerPid) != 0 &&
                    ownerPid == appPid ? window : IntPtr.Zero;
            }
        } catch (ArgumentException) {
            return IntPtr.Zero; // The process exited while locating its window.
        }
    }

    static bool IsAppWindow(IntPtr window, uint[] appPids) {
        uint pid;
        return GetWindowThreadProcessId(window, out pid) != 0 && Array.IndexOf(appPids, pid) >= 0;
    }

    public static bool HasAppForeground(uint[] appPids) {
        const uint GA_ROOTOWNER = 3;
        var window = GetForegroundWindow();
        return IsAppWindow(window, appPids) || IsAppWindow(GetAncestor(window, GA_ROOTOWNER), appPids);
    }

    public static void Activate(IntPtr target, uint appPid) {
        const int SW_RESTORE = 9;
        uint ownerPid;
        var targetThread = GetWindowThreadProcessId(target, out ownerPid);
        if (targetThread == 0 || ownerPid != appPid) return;
        if (IsIconic(target)) ShowWindowAsync(target, SW_RESTORE);
        if (SetForegroundWindow(target)) return;

        uint foregroundPid;
        var foregroundThread = GetWindowThreadProcessId(GetForegroundWindow(), out foregroundPid);
        var currentThread = GetCurrentThreadId();
        var foregroundAttached = foregroundThread != 0 && foregroundThread != targetThread &&
            foregroundThread != currentThread && AttachThreadInput(currentThread, foregroundThread, true);
        var targetAttached = currentThread != targetThread && AttachThreadInput(currentThread, targetThread, true);
        try {
            BringWindowToTop(target);
            SetForegroundWindow(target);
        } finally {
            if (targetAttached) AttachThreadInput(currentThread, targetThread, false);
            if (foregroundAttached) AttachThreadInput(currentThread, foregroundThread, false);
        }
    }

    public static string DescribeForeground() {
        var window = GetForegroundWindow();
        uint pid;
        var name = "<none>";
        if (GetWindowThreadProcessId(window, out pid) != 0) {
            name = "<unavailable>";
            try {
                using (var process = Process.GetProcessById((int)pid)) { name = process.ProcessName; }
            } catch (ArgumentException) {
                // The foreground process exited before lookup.
            } catch (InvalidOperationException) {
                // The process exited while reading its name.
            } catch (Win32Exception) {
                // The process name is unavailable to the current session.
            }
        }
        var title = new StringBuilder(1024);
        GetWindowText(window, title, title.Capacity);
        return String.Format("foregroundPid={0}, foregroundProcessName={1}, foregroundTitle='{2}'", pid, name, title);
    }

    public static bool TrySend(uint[] appPids, int[] keys) {
        if (!HasAppForeground(appPids)) return false;
        SendKeys(keys);
        return true;
    }

    public static void TapAlt() {
        // A complete Alt press lets Windows re-enable foreground activation.
        const int VK_MENU = 0x12;
        SendKeys(new[] { VK_MENU, -VK_MENU });
    }

    static void SendKeys(int[] keys) {
        var events = new Input[keys.Length];
        for (int i = 0; i < keys.Length; ++i) {
            var scan = MapVirtualKey((uint)Math.Abs(keys[i]), 0);
            if (scan == 0) throw new InvalidOperationException("No scan code for test key");
            events[i].Type = 1; // INPUT_KEYBOARD
            events[i].Data.Key.Scan = (ushort)scan;
            events[i].Data.Key.Flags = keys[i] < 0 ? 0x000au : 0x0008u; // SCANCODE and KEYUP
        }
        if (SendInput((uint)events.Length, events, Marshal.SizeOf(typeof(Input))) != events.Length)
            throw new Win32Exception(Marshal.GetLastWin32Error(), "Could not inject all test key events");
    }
}
'@
$appPid = ${app.pid}
$appPids = [uint32[]]@(${appPids.join(',')})
$keys = [int[]]@(${sequence.join(',')})
$timer = [System.Diagnostics.Stopwatch]::StartNew()
$target = [IntPtr]::Zero
$nextActivation = 0
$tappedAlt = $false
while ($timer.ElapsedMilliseconds -lt 5000) {
    if ([NativeDesktopInput]::TrySend($appPids, $keys)) { return }
    if ($timer.ElapsedMilliseconds -ge $nextActivation) {
        $window = [NativeDesktopInput]::FindTarget($appPid)
        if ($window -ne [IntPtr]::Zero) {
            if ($window -eq $target -and !$tappedAlt -and ![NativeDesktopInput]::HasAppForeground($appPids)) {
                [NativeDesktopInput]::TapAlt()
                $tappedAlt = $true
            }
            $target = $window
            [NativeDesktopInput]::Activate($target, $appPid)
            $nextActivation = $timer.ElapsedMilliseconds + 300
        }
    }
    Start-Sleep -Milliseconds 75
}
$foreground = [NativeDesktopInput]::DescribeForeground()
throw "Timed out waiting for the test window ($foreground, appPid=$appPid, targetHwnd=$target)"
`);
    },
    async pointer(x, y) {
      await client.request('POST', route('/actions'), {
        actions: [
          {
            type: 'pointer',
            id: 'mouse',
            parameters: { pointerType: 'mouse' },
            actions: [
              {
                type: 'pointerMove',
                duration: 0,
                origin: 'viewport',
                x: Math.round(x),
                y: Math.round(y),
              },
              { type: 'pointerDown', button: 0 },
              { type: 'pointerUp', button: 0 },
            ],
          },
        ],
      });
      await client.request('DELETE', route('/actions'));
    },
    // Linux changes the real GTK setting on the private display; WebView2 has
    // no per-session system setting, so Windows emulates the media features.
    async media(scheme, reduceMotion = false) {
      if (platform === 'linux') return display.media(scheme, reduceMotion);
      await client.request('POST', route('/ms/cdp/execute'), {
        cmd: 'Emulation.setEmulatedMedia',
        params: {
          features: [
            { name: 'prefers-color-scheme', value: scheme },
            {
              name: 'prefers-reduced-motion',
              value: reduceMotion ? 'reduce' : 'no-preference',
            },
          ],
        },
      });
      return { scheme, reduceMotion, scope: 'webview2-cdp-emulated-media' };
    },
    async clipboard() {
      const text =
        platform === 'linux'
          ? (
              await run(await tool('xclip'), ['-selection', 'clipboard', '-out'], {
                env: environment,
                maxBuffer: 64 * 1024 * 1024,
              })
            ).stdout
          : await powershell(
              '[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Console]::Out.Write((Get-Clipboard -Raw))',
            );
      return text.replaceAll('\r\n', '\n');
    },
    async memory() {
      return processTree(driverProcess.pid);
    },
    async failureProcesses() {
      const at = Date.now();
      await writeFile(
        path.join(scratch, 'host-failure.json'),
        JSON.stringify(await hostEvidence(), null, 2),
      );
      const tree = await processTree(driverProcess.pid);
      await writeFile(
        path.join(scratch, 'failure-processes.json'),
        JSON.stringify({ at, tree }, null, 2),
      );
      if (platform !== 'linux') return;
      for (const item of tree) {
        const threads = [];
        try {
          for (const tid of await readdir(`/proc/${item.pid}/task`)) {
            const thread = { tid };
            for (const field of ['status', 'stat', 'wchan', 'stack']) {
              thread[field] = await readFile(
                `/proc/${item.pid}/task/${tid}/${field}`,
                'utf8',
              ).catch((error) => String(error));
            }
            threads.push(thread);
          }
        } catch (error) {
          threads.push({ error: String(error) });
        }
        await writeFile(
          path.join(scratch, `failure-threads-${item.pid}.json`),
          JSON.stringify(
            {
              at: Date.now(),
              mappings: await readFile(`/proc/${item.pid}/maps`, 'utf8').catch(String),
              threads,
            },
            null,
            2,
          ),
        );
      }
      for (const item of tree.filter((item) => /autosar-config|WebKitWeb/.test(item.name))) {
        if (
          !(await processes()).some(
            (live) => live.pid === item.pid && live.identity === item.identity,
          )
        )
          continue;
        const startedAt = Date.now();
        const stack = await run(
          'gdb',
          [
            '--batch',
            '-nx',
            '-iex',
            'set auto-load off',
            '-iex',
            'set debuginfod enabled off',
            '-p',
            String(item.pid),
            '-ex',
            'set pagination off',
            '-ex',
            'thread apply all bt',
            '-ex',
            'detach',
          ],
          {
            timeout: 20000,
            killSignal: 'SIGKILL',
            maxBuffer: 16 * 1024 * 1024,
          },
        )
          .then((result) => ({ ...result, outcome: 'completed' }))
          .catch((error) => ({
            outcome: 'failed',
            code: error.code,
            signal: error.signal,
            killed: error.killed,
            stdout: error.stdout ?? '',
            stderr: String(error) + '\n' + (error.stderr ?? ''),
          }));
        await writeFile(
          path.join(scratch, `failure-backtrace-${item.pid}.txt`),
          `${stack.stdout}\n${stack.stderr}`,
        );
        await writeFile(
          path.join(scratch, `failure-debugger-${item.pid}.json`),
          JSON.stringify(
            {
              pid: item.pid,
              startedAt,
              finishedAt: Date.now(),
              outcome: stack.outcome,
              code: stack.code,
              signal: stack.signal,
              killed: stack.killed,
              statusAfter: await readFile(`/proc/${item.pid}/status`, 'utf8').catch(String),
            },
            null,
            2,
          ),
        );
      }
    },
    // Close the session, end the driver tree and prove nothing survived.
    async close() {
      const evidenceError = await evidence?.close().then(
        () => undefined,
        (error) => error,
      );
      const tree = await processTree(driverProcess.pid);
      let closeError;
      try {
        await writeFile(
          path.join(scratch, 'host-end.json'),
          JSON.stringify(await hostEvidence(), null, 2),
        );
        await client.request('DELETE', route(''));
      } catch (error) {
        closeError = error;
      } finally {
        if (platform === 'linux') {
          try {
            process.kill(-driverProcess.pid, 'SIGTERM');
            // A debugger can leave the application stopped after detaching.
            // Resume the owned group so pending termination can be delivered.
            process.kill(-driverProcess.pid, 'SIGCONT');
          } catch (error) {
            if (error.code !== 'ESRCH') throw error;
          }
        } else {
          await run('taskkill', ['/PID', String(driverProcess.pid), '/T', '/F']).catch(
            () => undefined,
          );
        }
        await stopped(driverProcess);
        await display?.cleanup();
      }
      const survivors = [];
      await until(
        async () => {
          const current = await processes();
          survivors.length = 0;
          const remaining = new Map(current.map((item) => [item.pid, item]));
          for (const item of tree)
            if (remaining.get(item.pid)?.identity === item.identity)
              survivors.push(remaining.get(item.pid));
          return survivors.length === 0;
        },
        'the application process tree to exit',
        15000,
      ).catch(() => {
        throw new Error(
          `Desktop session left processes running: ${JSON.stringify(survivors, null, 2)}`,
        );
      });
      process.off('exit', abandon);
      await writeFile(path.join(scratch, 'process-tree.json'), JSON.stringify(tree, null, 2));
      const outputErrors = [...(await outputCapture), evidenceError].filter(Boolean);
      if (outputErrors.length)
        throw new AggregateError(
          [...(closeError ? [closeError] : []), ...outputErrors],
          'Driver output capture failed during desktop close',
        );
      if (closeError) throw closeError;
    },
  };
}
