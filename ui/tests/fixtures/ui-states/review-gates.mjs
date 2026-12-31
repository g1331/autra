import assert from 'node:assert/strict';
import { EXECUTION_TOOLS, makeObject } from './helpers.mjs';
import {
  checkReadable as read,
  openDialog,
  closeDialog,
  assertGatewayRow,
} from '../../ui-review/interactions.mjs';

export function requireTools(session) {
  for (const key of ['compiler', 'objdump', 'git', 'python', 'cmake', 'ninja']) {
    const path = session.capabilities.executionTools?.[key];
    assert(typeof path === 'string' && path.trim(), 'Missing executionTools.' + key);
    assert(
      session.toolchainDoctor?.tools?.some(
        (tool) => tool.id === key && tool.resolvedPath === path && tool.status === 'ok',
      ),
      'Missing toolchainDoctor.tools.' + key,
    );
  }
  assert.equal(session.toolchainDoctor.tools.length, 6);
}

function prepareRecheck(session) {
  requireTools(session);
  session.doctorCalls = 0;
  session.handlers = {
    ...session.handlers,
    run_toolchain_doctor: ({ state }) => ({
      ...state.toolchainDoctor,
      durationMs: ++session.doctorCalls === 1 ? state.toolchainDoctor.durationMs : 437,
    }),
  };
}

export async function checkRecheck(page, session) {
  const duration = page.locator('.settings-dialog .doctor-duration');
  await read(duration, String(session.toolchainDoctor.durationMs));
  const initial = session.doctorCalls;
  assert.equal(initial, 1, 'Expected initial doctor call');
  await page.getByTestId('doctor-recheck-btn').click();
  await read(duration.filter({ hasText: '437' }), '437');
  assert.equal(session.doctorCalls, initial + 1, 'Expected one doctor recheck');
}

export function requireChannels(session) {
  const channels = session.linProjection?.channels;
  assert(
    channels?.length >= 2 &&
      new Set(channels.map((c) => c.linIfChannelPath)).size === channels.length,
    'Expected distinct LIN channels',
  );
  return channels;
}

function prepareConnection(session) {
  session.assemblyProjection = structuredClone(session.assemblyProjection);
  const model = session.assemblyProjection;
  const [source, target] = model.ports;
  model.ports = [source, target];
  model.connectors = [];
  source.connections = [];
  target.connections = [];
  const path = source.composition + '/WheelSpeedLink';
  session.handlers = {
    assembly_candidates: ({ reply, inputFp }) =>
      reply(inputFp, [
        {
          endpoint: target.endpoint,
          status: 'connectable',
          objectPath: target.endpoint.port,
          reason: null,
          generationDiagnostics: [],
        },
      ]),
    preview_assembly_change: ({ reply, inputFp, args }) => {
      assert.deepEqual(args.request.connect.query.from, source.endpoint);
      assert.deepEqual(args.request.connect.to, target.endpoint);
      return reply(inputFp, {
        revision: model.revision,
        path,
        affected: [path],
        removed: [],
        blockers: [],
        before: [],
        after: [],
        generationDiagnostics: [],
        files: [
          {
            path: 'comp.arxml',
            changed: true,
            before: '<CONNECTORS/>',
            after:
              '<CONNECTORS><ASSEMBLY-SW-CONNECTOR><SHORT-NAME>WheelSpeedLink</SHORT-NAME></ASSEMBLY-SW-CONNECTOR></CONNECTORS>',
          },
        ],
      });
    },
  };
}
function prepareInstances(session) {
  // Exercise the type-only card fallback when the assembly service is unavailable.
  session.assemblyProjection = null;
  session.handlers = {
    assembly_projection: () => {
      throw new Error('Assembly projection unavailable');
    },
  };
  session.projection.objects = [
    makeObject('sensor', null, '/Types/WheelSensor', 'WheelSensor', null, {
      kind: 'APPLICATION-SW-COMPONENT-TYPE',
    }),
    ...['Left', 'Right'].map((name) =>
      makeObject(name, null, '/Composition/' + name, name, null, {
        kind: 'SW-COMPONENT-PROTOTYPE',
      }),
    ),
  ];
  session.projection.references = ['Left', 'Right'].map((objectId) => ({
    objectId,
    targetId: 'sensor',
    fieldId: 'ref-' + objectId,
  }));
}
function prepareApplication(session) {
  session.workspace.applicationInitialized = false;
  session.handlers = {
    preview_application_initialization: ({ inputFp, reply }) =>
      reply(inputFp, {
        revision: 'app-1',
        manifestBefore: '{}',
        manifestAfter: '{"application":"app/Seat.c"}',
        slots: [
          {
            producerSlot: 'SeatControl',
            componentPath: '/Body/Seat',
            sourcePaths: ['app/Seat.c'],
            generatedHeaders: ['Rte_Seat.h'],
            entrySymbols: ['Seat_Main'],
          },
        ],
        files: [
          { path: 'app/Seat.c', contents: '#include "Rte_Seat.h"\nvoid Seat_Main(void) {}\n' },
        ],
      }),
  };
}
function prepareChange(session) {
  session.handlers = {
    prepare_configuration_change: ({ inputFp, args, reply, state }) => {
      assert.equal(args.changeSet.changes.length, 1);
      const [change] = args.changeSet.changes;
      assert.equal(change.op, 'set-value');
      assert.deepEqual(
        change.field,
        { kind: 'existing', fieldId: 'f-sig-overlap-pos' },
        'Unexpected signal field',
      );
      const field = state.projection.fields.find((f) => f.fieldId === change.field.fieldId);
      assert.deepEqual(change.expected, field.current, 'Stale original signal value');
      const before = change.expected.value.lexeme;
      const after = change.value.value.lexeme;
      assert.equal(before, '8', 'Unexpected original signal value');
      assert.equal(after, '24', 'Unexpected submitted signal value');
      const obj = state.projection.objects.find((o) => o.objectId === field.objectId);
      return reply(inputFp, {
        changeRevision: 'change-1',
        inputFingerprint: inputFp,
        definitionFingerprint: state.capabilities.definitionFingerprint,
        diagnostics: [],
        impacts: [
          {
            changeId: change.changeId,
            objectId: obj.objectId,
            sourceId: obj.sourceId,
            path: obj.path,
            fieldId: field.fieldId,
            before,
            after,
            incoming: false,
          },
        ],
      });
    },
  };
}
function prepareBlockedRemoval(session) {
  const preview = session.handlers.preview_can_channel_removal;
  session.handlers.preview_can_channel_removal = async (ctx) => {
    const result = await preview(ctx);
    result.value.canApply = false;
    result.value.referenceImpacts = [
      {
        category: 'gatewayRoute',
        targetName: 'PowertrainFdChannel',
        targetPath: result.value.clusterPath,
        referencingPath: '/PduR/BodyRoute',
        referencingFile: 'gateway.arxml',
        blocking: true,
        reason: 'Referenced by BodyRoute',
      },
    ];
    return result;
  };
}
function prepareGateway(session, mode) {
  const model = session.gatewayProjection;
  if (mode === 'pdur') {
    // A new cross-channel route needs two dedicated, unclaimed endpoints.
    model.pdurRoutes = [];
    model.pdurEndpoints = model.pdurEndpoints
      .filter((ep) => ep.ownerKind === 'gateway')
      .map((ep) => ({
        ...ep,
        ownerKind: 'dedicated',
        ownerPath: null,
        comIpduPath: null,
        length: 8,
        txMode: null,
        txPeriodMs: null,
      }));
  } else {
    model.comMappings = [];
    model.pdurRoutes = [];
    model.pdurEndpoints = model.pdurEndpoints.filter((ep) => ep.ownerKind !== 'gateway');
    const [rx, tx] = model.comSignals;
    Object.assign(tx, {
      channelId: 'BodyComfortChannel',
      channelName: 'BodyComfortChannel',
      physicalChannelPath: '/Extract/BodyComfortChannel',
      isFd: false,
      dlc: 8,
      signalType: rx.signalType,
      unit: rx.unit,
      scaleFactor: rx.scaleFactor,
    });
  }
}
function prepareLargeProject(session) {
  session.handlers = {
    preview_project_creation: ({ args, reply, inputFp }) => {
      assert.equal(args.templateId, 'standard-ecu');
      assert(args.name && args.directory);
      const contents = [
        '<AUTOSAR>',
        ...Array.from(
          { length: 6511 },
          (_, i) => '  <AR-PACKAGE><SHORT-NAME>Pkg' + i + '</SHORT-NAME></AR-PACKAGE>',
        ),
        '</AUTOSAR>',
      ].join('\n');
      return reply(inputFp, {
        revision: 'large-project-1',
        templateId: args.templateId,
        name: args.name,
        directory: args.directory,
        acceptedExtensionDefinitions: [],
        files: [{ path: 'ecuc.arxml', contents }],
      });
    },
  };
}

function prepareLargeDelivery(session) {
  const files = session.generationPreview.files;
  for (let i = 0; i < 100; i++) {
    const path = 'GenData/Unit' + String(i).padStart(3, '0') + '.c';
    const contents =
      i === 99
        ? Array.from({ length: 3000 }, (_, n) => '/* ECU line ' + (n + 1) + ' */').join('\n')
        : '/* Unit ' + i + ' */';
    files.push({
      path,
      owner: 'generated',
      status: 'new',
      before: null,
      after: contents,
      contents,
    });
  }
}
const menu = async (page, group, action) => {
  await page.getByRole('menubar').getByRole('menuitem', { name: group }).click();
  await page.getByRole('menu').getByRole('menuitem', { name: action }).click();
};
const linCard = (page) => page.locator('.mod-card[data-mod="LinIf"]');
const settings = (page) => page.locator('.toolbar-settings-btn').click();
const checkIds = async (page, ...ids) => {
  for (const id of ids) await read(page.getByTestId(id));
};

export function buildReviewGates(fixtures) {
  function gate(state, baseId, trigger, verify, prepare, after = closeDialog, view = 'modal') {
    const base = fixtures.find((f) => f.id === baseId);
    return {
      id: view + '/' + state,
      state,
      view,
      kind: view === 'testbench' ? 'view' : 'modal',
      title: state,
      fullMatrix: true,
      localStorage: base.localStorage,
      buildSession(baseline) {
        const session = base.buildSession(baseline);
        prepare?.(session);
        return session;
      },
      async navigate(page, baseline, session) {
        await page
          .getByTestId(base.view === 'source-entry' ? 'welcome-window' : 'architecture-canvas')
          .waitFor();
        if (view === 'testbench') await trigger(page);
        else await openDialog(page, () => trigger(page, session));
        await verify(page, baseline, session);
        await page
          .locator(
            'html[lang="' +
              baseline.language +
              '"][data-theme="' +
              baseline.theme +
              '"][data-theme-preset="modern"]',
          )
          .waitFor();
        if (view !== 'testbench' && state !== 'help') {
          const footer = page.locator('.workbench-dialog > footer button');
          await footer.first().waitFor();
          for (const button of await footer.all()) await read(button);
        }
      },
      afterCapture: after,
    };
  }
  const normal = 'architecture/normal-focused';
  const running = 'testbench/running-stress';
  return [
    gate(
      'settings-appearance',
      normal,
      settings,
      async (page, { theme }) => {
        const modern = page.getByTestId('appearance-preset-modern');
        await read(modern.locator('.appearance-preset-name'));
        assert.equal(await modern.getAttribute('aria-pressed'), 'true');
        for (const mode of [theme === 'dark' ? 'light' : 'dark', theme]) {
          const button = page.getByTestId('appearance-mode-' + mode);
          await button.click();
          await page
            .locator('html[data-theme-preset="modern"][data-theme="' + mode + '"]')
            .waitFor();
          assert.equal(await button.getAttribute('aria-pressed'), 'true');
        }
        await read(page.locator('.settings-startup-section .checkbox-field'));
      },
      undefined,
      closeDialog,
      'settings',
    ),
    gate(
      'execution-tools',
      running,
      async (page) => {
        await settings(page);
        await page.getByRole('tab', { name: /执行工具|Execution tools/ }).click();
      },
      async (page, _, session) => {
        for (const [key, path] of Object.entries(session.capabilities.executionTools)) {
          const row = page.getByTestId('doctor-tool-' + key);
          await read(row.locator('.doctor-tool-path'), path);
          await read(row.getByText(/^(正常|OK)$/));
          await read(page.locator('label[for="settings-tool-' + key + '"]'));
          await read(page.locator('#settings-tool-' + key));
        }
        await read(page.locator('.settings-dialog footer .primary-button'));
        await checkIds(page, 'doctor-overall-status', 'doctor-recheck-btn', 'doctor-run-smoke-btn');
        await checkRecheck(page, session);
        const ready = session.capabilities.language === 'en' ? 'Toolchain ready' : '工具链就绪';
        await read(page.getByTestId('doctor-overall-status').filter({ hasText: ready }));
      },
      prepareRecheck,
      closeDialog,
      'settings',
    ),
    gate(
      'execution-running',
      running,
      (page) => page.getByTestId('nav-rail-testbench').click(),
      async (page) => {
        await checkIds(
          page,
          'tb-protocol-badge',
          'tb-status-epoch',
          'tb-status-session',
          'tb-stop-btn',
          'tb-restart-btn',
          'tb-rebuild-btn',
          'tb-send-can-btn',
        );
        await read(page.locator('[data-freshness="fresh"] .tb-status-title'));
        await page.getByTestId('tb-stop-btn').click({ trial: true });
        await page.locator('[data-testid="tb-doctor-chip"].is-ready').click();
        for (const key of Object.keys(EXECUTION_TOOLS))
          await read(
            page.getByTestId('tb-doctor-popover-tool-' + key).locator('.tb-doctor-popover-path'),
            EXECUTION_TOOLS[key],
          );
        await page.keyboard.press('Escape');
        await page.getByTestId('tb-doctor-popover').waitFor({ state: 'hidden' });
      },
      requireTools,
      async (page) => {
        const hint = page.getByTestId('tb-rt-dtc-unknown-scope');
        await read(hint, '19 02 FF');
        // At 1216 px the runtime grid naturally fits three 181 px cards.
        await page.setViewportSize({ width: 1216, height: 720 });
        const card = await page.getByTestId('tb-rt-dtc-card').boundingBox();
        assert(card && Math.abs(card.width - 181) <= 1, 'Expected a narrow DTC card');
        await read(hint, '19 02 FF');
        assert(
          await hint.evaluate(
            (el) =>
              el.scrollHeight <= el.clientHeight &&
              el.scrollWidth <= el.clientWidth &&
              el.clientHeight > parseFloat(getComputedStyle(el).lineHeight),
          ),
          'DTC scope hint truncated',
        );
      },
      'testbench',
    ),
    gate(
      'lin-channel-picker',
      'architecture/stress-38',
      (page) => linCard(page).click(),
      async (page, _, session) => {
        const channels = requireChannels(session);
        const list = page.getByTestId('lin-channel-picker-list');
        await list.waitFor();
        assert.equal(await list.getByRole('button').count(), channels.length);
        for (const channel of channels) {
          const item = list.locator('[data-lin-channel-path="' + channel.linIfChannelPath + '"]');
          await read(item.locator('.arch-instance-picker-name'), channel.shortName);
          await read(item.locator('.arch-instance-picker-path'), channel.linIfChannelPath);
        }
        await read(page.getByTestId('lin-channel-picker-search'));
        await read(page.locator('.lin-picker-item').last().getByText('Ch #1'));
      },
      requireChannels,
      async (page, session) => {
        await closeDialog(page);
        await page.getByTestId('architecture-canvas').waitFor();
        await openDialog(page, () => linCard(page).click());
        await page.getByTestId('lin-channel-picker-list').getByRole('button').nth(1).click();
        await page.locator('.workbench-dialog').waitFor({ state: 'detached' });
        await page
          .getByTestId('lin-channel-pane-' + session.linProjection.channels[1].shortName)
          .waitFor();
        await read(page.getByTestId('lin-channel-role'));
      },
    ),
    gate(
      'arch-instance-picker',
      normal,
      (page) => page.locator('.arch-app-body .mod-card[data-role="purple"]').click(),
      async (page) => {
        const list = page.getByTestId('arch-instance-picker-list');
        for (const name of ['Left', 'Right'])
          await read(list.getByText('/Composition/' + name, { exact: true }));
      },
      prepareInstances,
    ),
    gate(
      'help',
      normal,
      async (page) => {
        await page.locator('.toolbar-search').click();
        await page.getByText(/^(支持范围与依赖|Support and dependencies)$/).click();
      },
      async (page) => {
        const root = page.locator('.workbench-dialog');
        await read(root.locator('h3').first());
        await read(root.locator('.dialog-body > p').last());
        assert.equal(await root.locator('h3').count(), 4);
        await read(root.getByText('Ctrl+Shift+S', { exact: true }));
      },
      undefined,
      async (page) => {
        await closeDialog(page, { returnTo: page.locator('.toolbar-search') });
        const trigger = page.getByRole('menubar').getByRole('menuitem', { name: /^(帮助|Help)$/ });
        for (const method of ['click', 'Enter']) {
          await openDialog(page, async () => {
            if (method === 'click') await trigger.click();
            else await trigger.press('ArrowDown');
            const item = page
              .getByRole('menu')
              .getByRole('menuitem', { name: /^(支持范围与依赖|Support and dependencies)$/ });
            if (method === 'click') await item.click();
            else await item.press('Enter');
          });
          await read(page.locator('.workbench-dialog').getByText('Ctrl+Shift+S', { exact: true }));
          await closeDialog(page, { returnTo: trigger });
        }
      },
    ),
    gate(
      'application-preview',
      normal,
      (page) => menu(page, /^(工具|Tools)$/, /初始化用户应用|Initialize user application/),
      async (page) => {
        await read(page.locator('.preview-slot-dl dd').last(), 'Seat_Main');
        await read(page.locator('.preview-layout nav button'), 'app/Seat.c');
        await read(page.locator('.workbench-dialog footer .primary-button'));
      },
      prepareApplication,
    ),
    gate(
      'change-preview',
      'communication/stress-can-fd',
      async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        const field = page.locator('input[data-field-id="f-sig-overlap-pos"]');
        await field.fill('24');
        await page.getByRole('button', { name: /^(Preview changes|预览更改)$/ }).click();
      },
      async (page) => {
        await read(page.locator('.change-impact-path'), 'YawRateOverlapSensor');
        const values = page.locator('.change-impact-value');
        await read(values.first(), '8');
        await read(values.last(), '24');
        assert.deepEqual(await values.allTextContents(), ['8', '24']);
        await read(page.getByTestId('change-preview-fingerprints').getByRole('button'));
        await read(page.locator('.change-preview-dialog footer .primary-button'));
      },
      prepareChange,
    ),
    gate(
      'connection-preview',
      'scheduling/stress-ports',
      async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(3).click();
        for (const id of [
          'sched-tab-assembly',
          'asm-instance-item-PowertrainTorqueCoordinator_PrimaryCtrl_Instance_A',
          'asm-connect-port-toggle-btn',
          'asm-right-port-SensorFrontLeftWheelSpeed_Instance_A-R_WheelSpeedIn',
        ])
          await page.getByTestId(id).click();
        await page.getByTestId('asm-connector-name-input').fill('WheelSpeedLink');
        await page.getByTestId('asm-preview-connect-btn').click();
      },
      async (page) => {
        await read(
          page.getByTestId('connection-preview-dialog').locator('.asm-summary-meta span').first(),
          'R_WheelSpeedIn',
        );
        await read(page.getByTestId('connection-preview-apply-btn'));
      },
      prepareConnection,
    ),
    gate(
      'can-remove-blocked',
      'modal/can-channel-removal-last',
      async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.getByTestId('comm-channel-tab-PowertrainFdChannel').click({ button: 'right' });
        await page.getByTestId('comm-channel-menu-remove-PowertrainFdChannel').click();
      },
      async (page) => {
        await read(page.getByTestId('can-remove-blocking-banner'));
        await read(page.locator('[data-blocking="true"] .dbc-delta-ref-reason'), 'BodyRoute');
        await read(page.getByTestId('can-remove-footer-status'));
        assert(await page.getByTestId('can-remove-confirm-btn').isDisabled());
      },
      prepareBlockedRemoval,
    ),
    gate(
      'gateway-com-owned',
      'communication/gateway',
      async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        for (const id of ['comm-channel-tab-GW', 'gw-mode-pdur', 'gw-add-pdur-btn'])
          await page.getByTestId(id).click();
      },
      async (page) => {
        const hint = page
          .getByTestId('gw-source-com-owned-warning')
          .locator('[data-copy-key="editor.comm.gw.switchToComHint"][data-copy-role="standing"]');
        await read(hint);
        assert.equal(
          await hint.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getClientRects().length;
          }),
          1,
          'Com mapping hint wrapped',
        );
      },
    ),
    ...['pdur', 'com'].map((mode) =>
      gate(
        'create-gateway-' + mode,
        'communication/gateway',
        async (page) => {
          await page.locator('.tool-rail .nav-rail-item').nth(1).click();
          await page.getByTestId('comm-channel-tab-GW').click();
          await page.getByTestId('gw-mode-' + mode).click();
          await page.getByTestId('gw-add-' + mode + '-btn').click();
        },
        async (page) => {
          await page.getByTestId('gw-create-form-' + mode).waitFor();
          await page.getByTestId('gw-create-name-input').fill('BodyBridge');
          await page
            .getByTestId('gw-' + mode + '-dest-candidates')
            .locator('input')
            .check();
          await page.getByTestId('gw-create-continue-checkbox').check();
          assert(await page.getByTestId('gw-create-submit-btn').isEnabled());
          for (const id of [
            'name-input',
            'continue-checkbox',
            'preview-btn',
            'submit-btn',
            'cancel-btn',
          ])
            await read(page.getByTestId('gw-create-' + id));
          const label = page.locator('.workbench-dialog footer .diag-continue-check');
          await read(label);
          if (mode === 'com') {
            await read(page.getByTestId('gw-create-com-scope-note'));
          } else {
            assert.equal(
              await page.getByTestId('gw-create-com-scope-note').count(),
              0,
              'PduR create dialog must not render COM ARXML-only scope note',
            );
          }
          const controls = [
            label,
            ...['cancel', 'preview', 'submit'].map((action) =>
              page.getByTestId('gw-create-' + action + '-btn'),
            ),
          ];
          assertGatewayRow(await Promise.all(controls.map((el) => el.boundingBox())));
        },
        (session) => prepareGateway(session, mode),
      ),
    ),
    gate(
      'external-file-conflict',
      'modal/external-unsaved-conflict',
      fixtures.find((f) => f.id === 'modal/external-unsaved-conflict').navigate,
      async (page) => {
        const leaves = page
          .getByTestId('tb-external-unsaved-dialog')
          .locator('.tb-external-file-leaf');
        assert.equal(await leaves.count(), 2);
        await read(leaves.last(), 'CanIf_PBcfg.c');
        await checkIds(
          page,
          'tb-external-unsaved-compare',
          'tb-external-unsaved-keep',
          'tb-external-unsaved-cancel',
        );
      },
      undefined,
      async (page) => {
        await page.getByTestId('tb-external-unsaved-cancel').click();
        await page.locator('.workbench-dialog').waitFor({ state: 'detached' });
        await page.getByTestId('tb-external-reload-rebuild-btn').waitFor();
      },
    ),
    gate(
      'large-project-preview',
      'source-entry/empty',
      (page) => page.getByTestId('new-project-preview-btn').click(),
      async (page) => {
        const dialog = page.locator('.project-preview-dialog');
        await read(dialog.locator('.preview-layout nav [aria-current="true"]'), 'ecuc.arxml');
        const viewport = dialog.getByTestId('vcv-viewport');
        await viewport.evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        const last = viewport.locator('[data-line="6513"]');
        const number = last.locator('.vcv-ln[data-ln="6513"]');
        await number.waitFor({ state: 'visible' });
        // Generated gutter text has no DOM Range. Check its actual rendered
        // content and hit-test the first and last painted pixel rows instead.
        assert(
          await number.evaluate((el) => {
            const style = getComputedStyle(el, '::before');
            const box = el.getBoundingClientRect();
            const x = box.left + box.width / 2;
            return (
              style.content === '"6513"' &&
              style.display !== 'none' &&
              style.visibility === 'visible' &&
              Number(style.opacity) > 0 &&
              el.scrollWidth <= el.clientWidth &&
              el.scrollHeight <= el.clientHeight &&
              [Math.round(box.top) + 0.5, Math.round(box.bottom) - 0.5].every((y) =>
                el.contains(document.elementFromPoint(x, y)),
              )
            );
          }),
          'Line number 6513 missing, clipped or obscured',
        );
        await read(last.locator('.vcv-code'), '</AUTOSAR>');
        assert.equal(await last.locator('.vcv-code').textContent(), '</AUTOSAR>');
      },
      prepareLargeProject,
    ),
    gate(
      'large-delivery',
      'modal/export-handoff',
      fixtures.find((f) => f.id === 'modal/export-handoff').navigate,
      async (page) => {
        await page.getByTestId('gen-view-list').click();
        const rows = page.locator('.gen-list-row');
        await rows.last().waitFor();
        assert.equal(await rows.count(), 106);
        const file = rows.filter({ hasText: 'Unit099.c' });
        await read(file.locator('.gen-list-main'), 'Unit099.c');
        await file.press('Enter');
        await page
          .locator('.gen-list-row[aria-current="true"][data-file-path="GenData/Unit099.c"]')
          .waitFor();
        await page.getByTestId('gen-mode-source').click();
        const viewport = page.getByTestId('vcv-viewport');
        await viewport.focus();
        await viewport.evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        await read(viewport.locator('[data-line="3000"] .vcv-code'), 'ECU line 3000');
        await read(page.getByTestId('gen-preview-confirm'));
      },
      prepareLargeDelivery,
    ),
  ];
}
