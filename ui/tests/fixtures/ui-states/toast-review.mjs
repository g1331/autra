/**
 * Wave B10 (#1307) Dual-Notice & Error-Summary UI Review Fixtures.
 *
 * Kept in its own module (appended with a single spread in `registry.mjs`) so it stays
 * merge-isolated from concurrent PR #1313 work in `review-gates.mjs`.
 */
import {
  makeCapabilities,
  makeField,
  makeGenerationPreview,
  makeIntegrationInspection,
  makeProjection,
  makeRefField,
  makeSavePreview,
  makeToolchainDoctorReport,
  makeWorkspace,
} from './helpers.mjs';
import { buildCanFdStressScenario } from './views-basic.mjs';
import {
  buildDiagnosticsHandlers,
  buildDiagnosticsStressProjection,
  buildTestbenchSnapshot,
} from './views-advanced.mjs';
import { runToastPostCaptureInteractiveAssertions } from '../../ui-review/toast-assertions.mjs';

const SHA_1 = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SHA_2 = '11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff';
const SHA_3 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
const SHA_4 = '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0';

function makeAutoOpenSession(overrides = {}) {
  return {
    capabilities: makeCapabilities({
      hasWorkspace: true,
      ...(overrides.capabilities || {}),
    }),
    workspace: overrides.workspace || makeWorkspace(),
    projection: overrides.projection || makeProjection(),
    integrationInspection: overrides.integrationInspection || makeIntegrationInspection(),
    assemblyProjection: overrides.assemblyProjection || null,
    gatewayProjection: overrides.gatewayProjection || null,
    linProjection: overrides.linProjection || null,
    testbenchSnapshot: overrides.testbenchSnapshot || null,
    toolchainDoctor: overrides.toolchainDoctor || makeToolchainDoctorReport(),
    sourcesById: overrides.sourcesById || {},
    dbcChannels: overrides.dbcChannels || [],
    dbcDeltaPreview: overrides.dbcDeltaPreview || null,
    generationPreview: overrides.generationPreview || makeGenerationPreview(),
    generationPreviewFiles: overrides.generationPreviewFiles || {},
    savePreview: overrides.savePreview || makeSavePreview(),
    externalSdkProbe: overrides.externalSdkProbe || null,
    externalSdkBuild: overrides.externalSdkBuild || null,
    pendingExternalOpen: {
      kind: 'project',
      paths: ['/workspace/ecu-projects/demo-body-ecu/VehicleBodyEcu.autra'],
    },
    handlers: overrides.handlers || {},
  };
}

/**
 * Evaluates real Intel (little-endian) bit ranges for a ComIPdu's signals after applying
 * staged `set-field` changes, returning the first genuine overlap or `null` if disjoint.
 */
function findRealBitOverlap(projection, pduObjectId, changes = []) {
  const valueOverrides = new Map();
  for (const ch of changes) {
    if (
      (ch?.op === 'set-value' || ch?.op === 'set-field') &&
      ch?.field?.kind === 'existing' &&
      ch?.value?.state === 'explicit'
    ) {
      valueOverrides.set(ch.field.fieldId, ch.value.value?.lexeme);
    }
  }
  const signalIds = projection.fields
    .filter(
      (f) =>
        f.objectId === pduObjectId &&
        f.definitionId.endsWith('/ComIPduSignalRef') &&
        f.reference?.state === 'explicit' &&
        f.reference.target?.kind === 'existing' &&
        f.reference.target.objectId,
    )
    .map((f) => f.reference.target.objectId);

  const ranges = [];
  for (const sigId of signalIds) {
    const posField = projection.fields.find(
      (f) => f.objectId === sigId && f.definitionId.endsWith('/ComBitPosition'),
    );
    const lenField = projection.fields.find(
      (f) => f.objectId === sigId && f.definitionId.endsWith('/ComBitSize'),
    );
    if (!posField || !lenField) continue;
    const rawPos =
      valueOverrides.get(posField.fieldId) ??
      (posField.current?.state === 'explicit' ? posField.current.value?.lexeme : null);
    const rawLen =
      valueOverrides.get(lenField.fieldId) ??
      (lenField.current?.state === 'explicit' ? lenField.current.value?.lexeme : null);
    const start = Number.parseInt(String(rawPos ?? ''), 10);
    const len = Number.parseInt(String(rawLen ?? ''), 10);
    if (!Number.isFinite(start) || !Number.isFinite(len) || len <= 0) continue;
    ranges.push({
      sigId,
      posFieldId: posField.fieldId,
      start,
      len,
      bits: new Set(Array.from({ length: len }, (_, offset) => start + offset)),
    });
  }

  for (let i = 0; i < ranges.length; i += 1) {
    for (let j = i + 1; j < ranges.length; j += 1) {
      const a = ranges[i];
      const b = ranges[j];
      const shared = [...a.bits].filter((bit) => b.bits.has(bit)).sort((x, y) => x - y);
      if (shared.length > 0) {
        return { first: a, second: b, sharedBits: shared };
      }
    }
  }
  return null;
}

function makeAuthenticBitOverlapRejection(pduObj, editedFieldId, overlap) {
  return [
    {
      key: 'backend.arxml.changes.field_change_context',
      params: {
        change_id: 'chg-bit-overlap-1',
        field: JSON.stringify({ kind: 'existing', fieldId: editedFieldId }),
      },
    },
    [
      {
        key: 'backend.arxml.changes.configuration_diagnostic_context',
        params: {
          code: 'CAN_SIGNAL_OVERLAP',
          rule_id: 'native.definition.CAN_SIGNAL_OVERLAP',
          scope: '"definition"',
          severity: '"error"',
          file: '/workspace/ecu-projects/demo-body-ecu/ecuc.arxml',
          source_id: SHA_1,
          path: pduObj.path,
          object_id: pduObj.objectId,
          field_id: editedFieldId,
        },
      },
      { key: 'backend.definitions.validation.signal_overlap', params: {} },
      { key: 'backend.definitions.validation.assign_disjoint_signal_ranges', params: {} },
      {
        key: 'backend.arxml.changes.validation_witness_context',
        params: {
          rule_id: 'native.definition.CAN_SIGNAL_OVERLAP',
          subjects: JSON.stringify([
            SHA_1,
            SHA_2,
            SHA_3,
            SHA_4,
            pduObj.objectId,
            overlap.first.sigId,
            overlap.second.sigId,
          ]),
        },
      },
      { key: 'backend.definitions.validation.disjoint_bit_ranges_constraint', params: {} },
      `${overlap.first.start}:${overlap.first.len}:${overlap.second.start}:${overlap.second.len}:false:false:[${overlap.sharedBits.join(', ')}]`,
    ],
  ];
}

function makeNinjaCompileError() {
  const ninjaLines = [];
  for (let i = 1; i <= 92; i += 1) {
    ninjaLines.push(
      `[${i}/95] Building C object CMakeFiles/ecu_host.dir/generated/src/Module_${String(i).padStart(2, '0')}_PBcfg.c.o`,
    );
  }
  ninjaLines.push(
    '[93/95] Building C object CMakeFiles/ecu_host.dir/app/src/EchoApplication.c.o',
    'FAILED: CMakeFiles/ecu_host.dir/app/src/EchoApplication.c.o',
    '/usr/bin/gcc -I/workspace/ecu-projects/demo-body-ecu/out/ecu/include -O2 -c /workspace/ecu-projects/demo-body-ecu/out/ecu/app/src/EchoApplication.c -o CMakeFiles/ecu_host.dir/app/src/EchoApplication.c.o',
    "/workspace/ecu-projects/demo-body-ecu/out/ecu/app/src/EchoApplication.c:42:5: error: expected ';' before 'return'",
    '   42 |     return 0;',
    '      |     ^~~~~~',
    '/workspace/ecu-projects/demo-body-ecu/out/ecu/app/src/EchoApplication.c:47:1: error: expected declaration or statement at end of input',
    'ninja: build stopped: subcommand failed.',
  );
  return [
    {
      category: 'tool',
      code: 'BUILD_FAILED',
      file: null,
      object: null,
      message: {
        key: 'backend.execution.command_failed',
        params: {
          command:
            '["/opt/toolchain/bin/cmake", "--build", "/workspace/ecu-projects/demo-body-ecu/out/build", "--target", "ecu_host"]',
          cwd: '/workspace/ecu-projects/demo-body-ecu/out/ecu',
          status: 'Exited',
          exitCode: 'Some(1)',
          scope: 'build-ecu',
          pid: '48219',
          stdout: '/tmp/autra-exec-1/stdout.log',
          stderr: '/tmp/autra-exec-1/stderr.log',
          output: `stdout:\n${ninjaLines.join('\n')}\nstderr:\n`,
        },
      },
      remedy: { key: 'backend.doctor.smoke_build_failed', params: {} },
    },
  ];
}

export function buildToastReviewFixtures() {
  return [
    {
      id: 'toast-review/comm-bit-overlap-dual',
      view: 'communication',
      state: 'bit-overlap-dual-toast',
      kind: 'view',
      title:
        'Notice Gate · Dual In-Flow Notices (Save Permission + ChassisTelemetryFdRx 16–23 Overlap)',
      flagship: true,
      en1080: true,
      buildSession: ({ theme, language }) => {
        const comm = buildCanFdStressScenario({
          withOverlap: false,
          withLongChineseComments: false,
        });
        // Start with genuinely disjoint Intel signals on ChassisTelemetryFdRx:
        //   VehicleWheelSpeedFL: bits 8..23 (start 8, len 16)
        //   YawRateOverlapSensor: bits 24..39 (start 24, len 16)
        // Editing YawRateOverlapSensor start bit from 24 -> 16 triggers authentic 16..23 overlap!
        const speedPosField = comm.projection.fields.find((f) => f.fieldId === 'f-sig-speed-pos');
        if (speedPosField && speedPosField.current?.state === 'explicit') {
          speedPosField.current.value.lexeme = '8';
        }
        const pduObj = comm.projection.objects.find((o) => o.objectId === 'compdu-fd-rx');
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          ...comm,
          workspace: { ...comm.workspace, dirty: true },
          handlers: {
            save_integration: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                workspace: state.workspace,
                error:
                  'Permission denied (os error 13): /workspace/ecu-projects/demo-body-ecu/ecuc.arxml',
              }),
            prepare_configuration_change: ({ state, args, inputFp, reply }) => {
              const changes = args?.changeSet?.changes ?? [];
              const overlap = findRealBitOverlap(state.projection, pduObj.objectId, changes);
              if (overlap) {
                const editedFieldId =
                  changes.find((c) => c?.field?.kind === 'existing')?.field?.fieldId ??
                  overlap.second.posFieldId;
                throw makeAuthenticBitOverlapRejection(pduObj, editedFieldId, overlap);
              }
              return reply(inputFp, {
                changeRevision: 'rev-no-overlap',
                files: [],
                diagnostics: [],
              });
            },
          },
        });
      },
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.waitForSelector('[data-testid="comm-detail-pane"]');
        // 1. Trigger persistent save failure (#1282) via Ctrl+S
        await page.keyboard.press('Control+s');
        await page.waitForSelector(
          '[data-testid="workspace-notice-toast"][data-persistent="true"]',
        );
        // 2. Edit YawRateOverlapSensor start bit from 24 -> 16 (genuinely overlapping VehicleWheelSpeedFL 8..23 on 16–23)
        const overlapStartInput = page
          .locator('.comm-signals-table input.cell-input[data-field-id="f-sig-overlap-pos"]')
          .first();
        await overlapStartInput.click();
        await overlapStartInput.fill('16');
        await overlapStartInput.press('Tab');
        await page.waitForSelector('.batch-bar');
        await page.locator('.batch-bar button').first().click();
        await page.waitForFunction(
          () => document.querySelectorAll('[data-testid="workspace-notice-toast"]').length === 2,
          null,
          { timeout: 6000 },
        );
        // Keep Communication scroll at top so header buttons (Export DBC), Gateway tab, filter bar,
        // and sticky bottom .batch-bar are all simultaneously visible without obstruction.
        await page.evaluate(() => {
          const content = document.querySelector('.document-content');
          if (content) content.scrollTop = 0;
        });
      },
      afterCapture: (page) =>
        runToastPostCaptureInteractiveAssertions(page, {
          fixtureId: 'toast-review/comm-bit-overlap-dual',
        }),
    },
    {
      id: 'toast-review/diag-openuri-dual',
      view: 'diagnostics',
      state: 'openuri-dual-toast',
      kind: 'view',
      title:
        'Notice Gate · Dual In-Flow Notices (Save Permission + OpenURI) Clear of Header & Testbench CTAs',
      flagship: true,
      en1080: true,
      buildSession: ({ theme, language }) => {
        const diagProj = buildDiagnosticsStressProjection();
        diagProj.fields.push(
          makeRefField(
            'f-did-soc-sig-ref',
            'dcm-did-soc-sig',
            '/AUTOSAR/EcucDefs/Dcm/DcmDspDidSignal/DcmDspDidDataRef',
            'dcm-data-spd',
            '/Configuration/Dcm/DspData/Data_BatteryPackStateOfChargePct',
          ),
          makeRefField(
            'f-did-vin-sig-ref',
            'dcm-did-vin-sig',
            '/AUTOSAR/EcucDefs/Dcm/DcmDspDidSignal/DcmDspDidDataRef',
            'dcm-data-vin',
            '/Configuration/Dcm/DspData/Data_VehicleIdentificationNumber_17B',
          ),
          makeField(
            'f-data-spd-readfnc',
            'dcm-data-spd',
            '/AUTOSAR/EcucDefs/Dcm/DcmDspData/DcmDspDataReadFnc',
            'string',
            'App_ReadDid_SOC',
          ),
          makeField(
            'f-data-vin-readfnc',
            'dcm-data-vin',
            '/AUTOSAR/EcucDefs/Dcm/DcmDspData/DcmDspDataReadFnc',
            'string',
            'App_ReadDid_VIN',
          ),
        );
        const baseDesc = makeIntegrationInspection().description;
        const diagInspection = makeIntegrationInspection({
          description: {
            ...baseDesc,
            symbols: [
              {
                symbol: 'App_ReadDid_SOC',
                kind: 'function',
                definitionOwner: 'application/src/EchoApplication.c',
                consumers: [],
                arguments: [],
              },
              {
                symbol: 'App_ReadDid_VIN',
                kind: 'function',
                definitionOwner: 'application/src/EchoApplication.c',
                consumers: [],
                arguments: [],
              },
            ],
          },
        });
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'DiagFullStackEcu', dirty: true }),
          projection: diagProj,
          integrationInspection: diagInspection,
          testbenchSnapshot: buildTestbenchSnapshot({ running: true }),
          handlers: {
            ...buildDiagnosticsHandlers(),
            save_integration: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                workspace: state.workspace,
                error:
                  'Permission denied (os error 13): /workspace/ecu-projects/demo-body-ecu/ecuc.arxml',
              }),
            open_in_file_manager: ({ args }) => {
              throw {
                key: 'backend.desktop.open_file_manager_failed',
                params: {
                  path:
                    args.path ||
                    '/workspace/ecu-projects/demo-body-ecu/application/src/EchoApplication.c',
                  error:
                    'org.freedesktop.DBus.Error.ServiceUnknown: The name org.freedesktop.portal.OpenURI was not provided by any .service files; portal OpenDirectory fallback failed: D-Bus session portal unavailable',
                },
              };
            },
          },
        });
      },
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(2).click();
        await page.waitForSelector('[data-testid="diag-did-read-testbench"]');
        // 1. Trigger persistent save failure (#1282) via Ctrl+S
        await page.keyboard.press('Control+s');
        await page.waitForSelector(
          '[data-testid="workspace-notice-toast"][data-persistent="true"]',
        );
        // 2. Click "Implement callback" -> triggers OpenURI error toast alongside persistent save error
        await page.locator('[data-testid="diag-did-implement-callback"]').click();
        await page.waitForFunction(
          () => document.querySelectorAll('[data-testid="workspace-notice-toast"]').length === 2,
          null,
          { timeout: 6000 },
        );
        // Reset scroll to top so header actions (Export ODX-D, Open Testbench, Fine-tune in ECUC)
        // are cleanly visible below the in-flow notice region; bottom CTAs are verified in afterCapture.
        await page.evaluate(() => {
          const content = document.querySelector('.document-content');
          if (content) content.scrollTop = 0;
        });
      },
      afterCapture: (page) =>
        runToastPostCaptureInteractiveAssertions(page, {
          fixtureId: 'toast-review/diag-openuri-dual',
        }),
    },
    {
      id: 'toast-review/delivery-compile-dual',
      view: 'delivery',
      state: 'compile-error-dual-toast',
      kind: 'view',
      title:
        'Notice Gate · Dual In-Flow Notices (Save Permission + 90-line Ninja) Clear of Mode Cards & Testbench CTA',
      flagship: true,
      en1080: true,
      buildSession: ({ theme, language }) => {
        const comm = buildCanFdStressScenario({ withOverlap: false });
        const bodyInspection = makeIntegrationInspection({
          hostVerification: {
            applicable: false,
            summary: {
              key: 'backend.integration.handoff.applicability_custom_app',
              params: { component: 'BodyControlApp' },
            },
            prerequisites: [
              {
                code: 'single_application_component',
                satisfied: true,
                message: {
                  key: 'backend.integration.handoff.prereq_single_swc_ok',
                  params: { component: 'BodyControlApp' },
                },
              },
            ],
          },
        });
        return makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'standalone-virtual-ecu',
          },
          ...comm,
          workspace: { ...comm.workspace, dirty: false },
          integrationInspection: bodyInspection,
          testbenchSnapshot: buildTestbenchSnapshot({ running: false }),
          generationPreview: makeGenerationPreview({ deliveryMode: 'standalone-virtual-ecu' }),
          handlers: {
            save_integration: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                workspace: state.workspace,
                error:
                  'Permission denied (os error 13): /workspace/ecu-projects/demo-body-ecu/ecuc.arxml',
              }),
            generate_ecu_project: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                outputDirectory: state.capabilities.projectPaths.ecuOutputDirectory,
                target: state.capabilities.target,
                deliveryMode: 'standalone-virtual-ecu',
                files: [{ path: 'CMakeLists.txt', owner: 'generated', status: 'unchanged' }],
                issues: [],
              }),
            build_ecu: () => {
              throw makeNinjaCompileError();
            },
          },
        });
      },
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="ecu-delivery"]');
        // 1. Trigger persistent save failure (#1282) via Ctrl+S first (stays persistent across Generate + Build)
        await page.keyboard.press('Control+s');
        await page.waitForSelector(
          '[data-testid="workspace-notice-toast"][data-persistent="true"]',
        );
        // 2. Generate sources so Build becomes active, then trigger 90-line Ninja + EchoApplication.c syntax error
        const previewBtn = page
          .locator('[data-testid="ecu-delivery"] button.primary-button')
          .filter({ hasText: /预览源码|Preview source/i })
          .first();
        await previewBtn.click();
        await page.waitForSelector('[data-testid="gen-preview-confirm"]');
        await page.locator('[data-testid="gen-preview-confirm"]').click();
        await page.waitForSelector('[data-testid="generation-preview-viewer"]', {
          state: 'detached',
        });
        const buildBtn = page
          .locator('[data-testid="ecu-delivery"] button')
          .filter({ hasText: /^构建(?: ECU)?$|^Build(?: ECU)?$/i })
          .first();
        await buildBtn.waitFor({ state: 'visible' });
        await page.waitForFunction(
          () => {
            const buttons = [...document.querySelectorAll('[data-testid="ecu-delivery"] button')];
            const btn = buttons.find((b) =>
              /^(?:构建(?: ECU)?|Build(?: ECU)?)$/i.test(b.textContent?.trim() || ''),
            );
            return Boolean(btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true');
          },
          null,
          { timeout: 6000 },
        );
        await buildBtn.click();
        await page.waitForFunction(
          () => document.querySelectorAll('[data-testid="workspace-notice-toast"]').length === 2,
          null,
          { timeout: 6000 },
        );
        // Close bottom Build tool window via topbar toggle so Delivery mode cards and bottom CTAs
        // have full unobstructed vertical workspace.
        const bottomToggle = page.locator('[data-testid="layout-toggle-bottom"]');
        if ((await bottomToggle.getAttribute('aria-pressed')) === 'true') {
          await bottomToggle.click();
          await page.waitForFunction(
            () =>
              document
                .querySelector('[data-testid="layout-toggle-bottom"]')
                ?.getAttribute('aria-pressed') === 'false',
            null,
            { timeout: 3000 },
          );
        }
        await page.evaluate(() => {
          const content = document.querySelector('.document-content');
          if (content) content.scrollTop = 0;
        });
      },
      afterCapture: (page) =>
        runToastPostCaptureInteractiveAssertions(page, {
          fixtureId: 'toast-review/delivery-compile-dual',
        }),
    },
  ];
}
