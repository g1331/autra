// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { message, previewLanguage, translate, useLocale } from '../src/i18n';
import { GenerationPreviewViewer } from '../src/features/delivery/GenerationPreviewViewer';
import { IntegrationDelivery } from '../src/features/delivery/IntegrationDelivery';
import { renderChangePreview } from '../src/features/editing/ChangePreviewDialog';
import { DbcDeltaDialog } from '../src/features/project/DbcDeltaDialog';
import {
  classifyDbcAddBlockers,
  isWorkspaceConstraintFinding,
} from '../src/features/project/dbcDialogHelpers';
import { GatewayCreateDialog } from '../src/features/views/GatewayAuthoringDialogs';
import { stageDefaults } from '../src/features/delivery/stages';
import { withCommands } from './support/commands.mjs';
import {
  initialState,
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

const native = vi.hoisted(() => ({ invoke: vi.fn(), open: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(() => {}),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

let mockedWorkbenchController = null;
vi.mock('../src/app/useWorkbench', () => ({
  useWorkbench: () => mockedWorkbenchController,
}));

const { default: App } = await import('../src/app/App');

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
  mockedWorkbenchController = null;
  previewLanguage('system');
});

function readUiCss(relPath) {
  return fs.readFileSync(path.resolve(process.cwd(), 'src', relPath), 'utf8');
}

function cssBlock(css, selectorPattern) {
  const match = css.match(selectorPattern);
  expect(match, `expected CSS block matching ${selectorPattern}`).not.toBeNull();
  return match[0];
}

function ChangePreviewHarness({ controller }) {
  const locale = useLocale();
  return renderChangePreview(controller, locale);
}

function DbcDeltaHarness({ controller }) {
  const locale = useLocale();
  return React.createElement(DbcDeltaDialog, { controller, locale });
}

describe('Issue #1125 Item 1: GenerationPreview long path header overflow protection', () => {
  test('GenerationPreviewViewer.css keeps .gen-file-header non-wrapping and width-bounded', () => {
    const css = readUiCss('features/delivery/GenerationPreviewViewer.css');
    const headerBlock = cssBlock(css, /\.gen-file-header\s*\{[^}]*\}/s);
    expect(headerBlock).toContain('flex-wrap: nowrap;');
    expect(headerBlock).toContain('min-width: 0;');
    expect(headerBlock).toContain('max-width: 100%;');

    const headerTopBlock = cssBlock(css, /\.gen-file-header-top\s*\{[^}]*\}/s);
    expect(headerTopBlock).toContain('min-width: 0;');
    expect(headerTopBlock).toContain('max-width: 100%;');

    const pathBlock = cssBlock(
      css,
      /\.gen-file-header-top\s*>\s*\.preview-file-meta-path\s*\{[^}]*\}/s,
    );
    expect(pathBlock).toContain('flex: 1 1 0;');
    expect(pathBlock).toContain('min-width: 0;');
    expect(pathBlock).toContain('overflow: hidden;');
    expect(pathBlock).toContain('text-overflow: ellipsis;');
  });

  test('renders >= 60-char file path inside .gen-file-header alongside Diff/Full source toggle', () => {
    const longPath =
      'generated/bsw/communication/canif/CanIf_PBcfg_BodyClusterChassisGateway_Extended.c';
    expect(longPath.length).toBeGreaterThanOrEqual(60);

    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      const view = render(
        React.createElement(GenerationPreviewViewer, {
          files: [
            {
              path: longPath,
              status: 'changed',
              owner: 'generated',
              producerId: 'canif-pbcfg',
              snapshotOf: null,
              before: 'const int a = 1;\n',
              after: 'const int a = 2;\n',
            },
          ],
          selectedPath: longPath,
          onSelectPath: vi.fn(),
        }),
      );
      const header = view.container.querySelector('.gen-file-header');
      expect(header).not.toBeNull();
      const pathSpan = header.querySelector('.gen-file-header-top > .preview-file-meta-path');
      expect(pathSpan?.getAttribute('title')).toBe(longPath);
      expect(within(header).getByTestId('gen-mode-diff')).toBeTruthy();
      expect(within(header).getByTestId('gen-mode-source')).toBeTruthy();
      cleanup();
    }
  });
});

describe('Issue #1125 Item 2: ChangePreviewDialog Technical Fingerprint breakable paths', () => {
  test('Primitives.css wraps .kv-key with overflow-wrap: anywhere while preserving .kv-val flex-shrink: 0', () => {
    const css = readUiCss('shared/ui/Primitives.css');
    const keyBlock = cssBlock(css, /\.kv-key\s*\{[^}]*\}/s);
    expect(keyBlock).toContain('min-width: 0;');
    expect(keyBlock).toContain('overflow-wrap: anywhere;');

    const valBlock = cssBlock(css, /\.kv-val\s*\{[^}]*\}/s);
    expect(valBlock).toContain('flex-shrink: 0;');
  });

  test('routes 90+ char ARXML changeIdEntries paths through renderBreakablePath (<wbr>) in zh-CN and en', () => {
    const longArxmlPath =
      '/AUTOSAR_Platform/VehicleBodyControlDomain/CommunicationStack/CanIf/CanIfCtrlDrvCfg_PrimaryChassisGatewayController/CanIfTxPduCfg_BodyClusterSpeedMirror_0x420';
    expect(longArxmlPath.length).toBeGreaterThanOrEqual(90);

    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      const controller = {
        applyChanges: vi.fn(),
        busy: null,
        cancelChangePreview: vi.fn(),
        cancelOperation: vi.fn(),
        notice: null,
        preparedChangeSet: { changes: [] },
        projection: mockProjection({
          fields: [
            {
              fieldId: 'fld-1',
              objectId: 'obj-1',
              definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfTxPduCfg/CanIfTxPduCanId',
              kind: 'integer',
            },
          ],
        }),
        changePreview: {
          inputFingerprint: 'sha256:11112222333344445555666677778888',
          definitionFingerprint: 'sha256:aaaaaabbbbbbccccccddddddeeeeeeff',
          changeRevision: 'rev-42',
          diagnostics: [],
          impacts: [
            {
              changeId: 'chg-0x420-abcdef0123456789',
              sourceId: 's1',
              objectId: 'obj-1',
              fieldId: 'fld-1',
              path: longArxmlPath,
              before: '1056',
              after: '1057',
              incoming: false,
            },
          ],
        },
      };
      const view = render(React.createElement(ChangePreviewHarness, { controller }));
      const fpSection = view.getByTestId('change-preview-fingerprints');
      const trigger = fpSection.querySelector('button.disclosure-trigger');
      fireEvent.click(trigger);

      const idKeys = fpSection.querySelectorAll('.change-fingerprint-ids .kv-key');
      expect(idKeys.length).toBe(1);
      expect(idKeys[0].textContent).toContain(longArxmlPath);
      expect(idKeys[0].querySelectorAll('wbr').length).toBeGreaterThanOrEqual(5);
      cleanup();
    }
  });
});

describe('Issue #1125 Item 3: DbcDeltaDialog & CanChannelRemovalDialog border cleanup and fixed tables', () => {
  test('removes all >= 2px left accent stripes from DbcDeltaDialog.css and CanChannelRemovalDialog.css', () => {
    const dbcCss = readUiCss('features/project/DbcDeltaDialog.css');
    const removeCss = readUiCss('features/project/CanChannelRemovalDialog.css');

    for (const [name, css] of [
      ['DbcDeltaDialog.css', dbcCss],
      ['CanChannelRemovalDialog.css', removeCss],
    ]) {
      expect(css, `${name} must not declare border-left-width >= 2px`).not.toMatch(
        /border-left-width\s*:\s*[2-9]px/,
      );
      expect(css, `${name} must not declare border-left >= 2px`).not.toMatch(
        /border-left\s*:\s*[2-9]px/,
      );
      expect(css, `${name} must not declare inset left stripe`).not.toMatch(/inset\s+[2-9]px\s+0/);
    }
  });

  test('applies table-layout: fixed and overflow-wrap: anywhere on ref and remap tables', () => {
    const dbcCss = readUiCss('features/project/DbcDeltaDialog.css');
    const removeCss = readUiCss('features/project/CanChannelRemovalDialog.css');

    const refTable = cssBlock(dbcCss, /\.dbc-delta-ref-table\s*\{[^}]*\}/s);
    expect(refTable).toContain('table-layout: fixed;');
    expect(refTable).toContain('width: 100%;');
    expect(refTable).toContain('min-width: 0;');

    const remapTable = cssBlock(dbcCss, /\.dbc-add-remap-table\s*\{[^}]*\}/s);
    expect(remapTable).toContain('table-layout: fixed;');
    expect(remapTable).toContain('width: 100%;');
    expect(remapTable).toContain('min-width: 0;');

    const removeRefTable = cssBlock(removeCss, /\.can-remove-ref-table\s*\{[^}]*\}/s);
    expect(removeRefTable).toContain('table-layout: fixed;');
    expect(removeRefTable).toContain('width: 100%;');
    expect(removeRefTable).toContain('min-width: 0;');

    const refCell = cssBlock(dbcCss, /\.dbc-delta-ref-cell\s*\{[^}]*\}/s);
    expect(refCell).toContain('overflow-wrap: anywhere;');

    const refReason = cssBlock(dbcCss, /\.dbc-delta-ref-reason\s*\{[^}]*\}/s);
    expect(refReason).toContain('overflow-wrap: anywhere;');

    const remapNames = cssBlock(dbcCss, /\.dbc-add-remap-name,\s*\.dbc-add-remap-gen\s*\{[^}]*\}/s);
    expect(remapNames).toContain('overflow-wrap: anywhere;');
    expect(remapNames).not.toContain('text-overflow: ellipsis;');
  });
});

describe('Issue #1125 Item 4: Delivery mode card title wrapping', () => {
  test('IntegrationDelivery.css allows .delivery-mode-card-title to wrap instead of ellipsis-clipping', () => {
    const css = readUiCss('features/delivery/IntegrationDelivery.css');
    const titleBlock = cssBlock(css, /\n\.delivery-mode-card-title\s*\{[^}]*\}/s);
    expect(titleBlock).toContain('white-space: normal;');
    expect(titleBlock).toContain('overflow-wrap: anywhere;');
    expect(titleBlock).not.toContain('text-overflow: ellipsis;');
    expect(titleBlock).not.toContain('white-space: nowrap;');
  });

  test('renders full Chinese and English delivery mode card titles cleanly', () => {
    for (const [lang, expected] of [
      ['zh-CN', '纯配置层 (Config-Only / GenData)'],
      ['en', 'Config-Only / GenData'],
    ]) {
      previewLanguage(lang);
      const controller = withCommands({
        ...initialState(),
        workspace: mockWorkspace(),
        native: true,
        capabilities: mockCapabilities({ hasWorkspace: true }),
        projection: mockProjection(),
        stages: stageDefaults,
        unapplied: false,
        actionReason: () => '',
        applicationWarnings: [],
        applicationRecoveryFiles: [],
      });
      const view = render(React.createElement(IntegrationDelivery, { controller, active: true }));
      const configCard = view.getByTestId('delivery-mode-config-only');
      expect(configCard.querySelector('.delivery-mode-card-title')?.textContent).toBe(expected);
      cleanup();
    }
  });
});

describe('Issue #1125 Item 5: GatewayCreateDialog unobstructed candidate primary names', () => {
  test('CommunicationGateway.css lets .gw-candidate-name wrap cleanly with dedicated badge row', () => {
    const css = readUiCss('features/views/CommunicationGateway.css');
    const nameBlock = cssBlock(css, /\.gw-candidate-name\s*\{[^}]*\}/s);
    expect(nameBlock).toContain('white-space: normal;');
    expect(nameBlock).toContain('overflow-wrap: anywhere;');
    expect(nameBlock).not.toContain('white-space: nowrap;');
    expect(nameBlock).not.toContain('text-overflow: ellipsis;');

    const badgesBlock = cssBlock(css, /\.gw-candidate-badges\s*\{[^}]*\}/s);
    expect(badgesBlock).toContain('flex-wrap: wrap;');
  });

  test('renders same-prefix candidates on unobstructed first row separated from long channel badges', () => {
    const longSrcCh = 'PowertrainVehicleDynamicsControlCanChannel';
    const longDestCh = 'BodyClusterChassisHighSpeedGatewayCanChannel';
    expect(longDestCh.length).toBeGreaterThanOrEqual(35);

    const model = {
      channels: [
        {
          id: longSrcCh,
          name: longSrcCh,
          physicalChannelPath: `/Extract/${longSrcCh}/Channel`,
          clusterPath: `/Extract/${longSrcCh}`,
          controllerPath: `/Config/Can/${longSrcCh}`,
          controllerObjectId: 'c1',
          fdEnabled: false,
          nominalBitrate: 500000,
          dataBitrate: null,
          maxDlc: 8,
        },
        {
          id: longDestCh,
          name: longDestCh,
          physicalChannelPath: `/Extract/${longDestCh}/Channel`,
          clusterPath: `/Extract/${longDestCh}`,
          controllerPath: `/Config/Can/${longDestCh}`,
          controllerObjectId: 'c2',
          fdEnabled: true,
          nominalBitrate: 500000,
          dataBitrate: 2000000,
          maxDlc: 64,
        },
      ],
      pdurEndpoints: [
        {
          canIfPduPath: '/Config/CanIf/CanIfRxPdu_PowertrainWheelSpeed_0x310',
          canIfPduName: 'CanIfRxPdu_PowertrainWheelSpeed_0x310',
          canIfPduObjectId: 'rx-1',
          globalPduPath: '/Config/EcuC/Pdu_Rx_310',
          globalPduName: 'Pdu_Rx_310',
          channelId: longSrcCh,
          channelName: longSrcCh,
          physicalChannelPath: `/Extract/${longSrcCh}/Channel`,
          direction: 'rx',
          canId: 0x310,
          idFormat: 'standard',
          isFd: false,
          acceptsFd: false,
          length: 8,
          rxLengthCheck: true,
          ownerKind: 'dedicated',
          ownerPath: null,
          comIpduPath: null,
          txMode: null,
          txPeriodMs: null,
          rxTimeoutMs: null,
          framePath: null,
          frameName: null,
        },
        {
          canIfPduPath: '/Config/CanIf/CanIfTxPdu_BodyClusterSpeedMirror_0x420',
          canIfPduName: 'CanIfTxPdu_BodyClusterSpeedMirror_0x420',
          canIfPduObjectId: 'tx-420',
          globalPduPath: '/Config/EcuC/Pdu_Tx_420',
          globalPduName: 'Pdu_Tx_420',
          channelId: longDestCh,
          channelName: longDestCh,
          physicalChannelPath: `/Extract/${longDestCh}/Channel`,
          direction: 'tx',
          canId: 0x420,
          idFormat: 'standard',
          isFd: false,
          acceptsFd: false,
          length: 8,
          rxLengthCheck: false,
          ownerKind: 'dedicated',
          ownerPath: null,
          comIpduPath: null,
          txMode: null,
          txPeriodMs: null,
          rxTimeoutMs: null,
          framePath: null,
          frameName: null,
        },
        {
          canIfPduPath: '/Config/CanIf/CanIfTxPdu_BodyClusterSpeedMirror_0x421',
          canIfPduName: 'CanIfTxPdu_BodyClusterSpeedMirror_0x421',
          canIfPduObjectId: 'tx-421',
          globalPduPath: '/Config/EcuC/Pdu_Tx_421',
          globalPduName: 'Pdu_Tx_421',
          channelId: longDestCh,
          channelName: longDestCh,
          physicalChannelPath: `/Extract/${longDestCh}/Channel`,
          direction: 'tx',
          canId: 0x421,
          idFormat: 'standard',
          isFd: false,
          acceptsFd: false,
          length: 8,
          rxLengthCheck: false,
          ownerKind: 'dedicated',
          ownerPath: null,
          comIpduPath: null,
          txMode: null,
          txPeriodMs: null,
          rxTimeoutMs: null,
          framePath: null,
          frameName: null,
        },
      ],
      comSignals: [],
      pdurRoutes: [],
      comMappings: [],
      otherRoutes: [],
      cycles: [],
      canAuthorPdur: true,
      pdurAuthorBlockedReason: null,
      canAuthorComGw: true,
      comGwAuthorBlockedReason: null,
      comGwGenerationSupported: false,
      comGwGenerationNotice: null,
    };

    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      const view = render(
        React.createElement(GatewayCreateDialog, {
          controller: mockController(),
          model,
          mode: { kind: 'pdur' },
          idRadix: 'hex',
          onClose: vi.fn(),
          onLocateExisting: vi.fn(),
        }),
      );

      const list = view.getByTestId('gw-pdur-dest-candidates');
      const cand420 = within(list).getByTestId(
        'gw-pdur-candidate-CanIfTxPdu_BodyClusterSpeedMirror_0x420',
      );
      const cand421 = within(list).getByTestId(
        'gw-pdur-candidate-CanIfTxPdu_BodyClusterSpeedMirror_0x421',
      );

      for (const [card, expectedName] of [
        [cand420, 'CanIfTxPdu_BodyClusterSpeedMirror_0x420'],
        [cand421, 'CanIfTxPdu_BodyClusterSpeedMirror_0x421'],
      ]) {
        const head = card.querySelector('.gw-candidate-head');
        expect(head?.querySelector('.gw-candidate-name')?.textContent).toBe(expectedName);
        // Badges must NOT crowd .gw-candidate-head; they live on the dedicated secondary badge row.
        expect(head?.querySelector('.gw-item-badges')).toBeNull();
        const badgeRow = card.querySelector('.gw-candidate-badges');
        expect(badgeRow?.textContent).toContain(longDestCh);
      }
      cleanup();
    }
  });
});

describe('Issue #1125 Item 6: DbcChannelAddPane workspace vs DBC blocker attribution', () => {
  const workspaceFinding = {
    severity: 'error',
    code: 'validationFailed',
    channel: 'AuxCan',
    messageName: null,
    signalName: null,
    message:
      'MODE_STATIC_CALLOUT: BswM mode-switch callout /Configuration/BswM/Callout_DemoEcu is missing an application handler.',
  };

  const dbcFrameFinding = {
    severity: 'error',
    code: 'invalidFrameLength',
    channel: 'AuxCan',
    messageName: 'LongFdFrame',
    signalName: null,
    message: message('backend.dbc.channel_add.classic_frame', { message: 'LongFdFrame' }),
  };

  const dbcBitrateFinding = {
    severity: 'error',
    code: 'validationFailed',
    channel: 'AuxCan',
    messageName: null,
    signalName: null,
    message: message('backend.dbc.channel_add.bitrate'),
  };

  test('classifyDbcAddBlockers separates workspace constraints from DBC import conflicts and mixed cases', () => {
    expect(isWorkspaceConstraintFinding(workspaceFinding)).toBe(true);
    expect(isWorkspaceConstraintFinding(dbcFrameFinding)).toBe(false);
    expect(isWorkspaceConstraintFinding(dbcBitrateFinding)).toBe(false);

    expect(classifyDbcAddBlockers([workspaceFinding])).toEqual({
      kind: 'workspace',
      workspaceCount: 1,
      dbcCount: 0,
    });
    expect(classifyDbcAddBlockers([dbcFrameFinding, dbcBitrateFinding])).toEqual({
      kind: 'dbc',
      workspaceCount: 0,
      dbcCount: 2,
    });
    expect(classifyDbcAddBlockers([workspaceFinding, dbcFrameFinding])).toEqual({
      kind: 'mixed',
      workspaceCount: 1,
      dbcCount: 1,
    });
  });

  function renderAddPaneWithFindings(findings) {
    const controller = {
      ...mockController(),
      dbcDeltaOpen: true,
      dbcDialogMode: 'add',
      dbcDeltaChannels: [],
      dbcAddPath: '/tmp/aux.dbc',
      dbcAddChannelName: 'AuxCan',
      dbcAddEcuNode: 'BodyEcu',
      dbcAddFdMode: 'auto',
      dbcAddNominalBitrate: '',
      dbcAddDataBitrate: '',
      dbcAddDiffPath: '',
      dbcAddPreviewInputs: {
        dbcPath: '/tmp/aux.dbc',
        channelName: 'AuxCan',
        ecuNode: 'BodyEcu',
        fdMode: 'auto',
        nominalBitrate: '',
        dataBitrate: '',
      },
      dbcAddPreview: {
        revision: 'add-rev-1',
        canApply: false,
        channelName: 'AuxCan',
        suggestedChannelName: 'AuxCan',
        assignedControllerId: 1,
        assignedCanIfCtrlId: 1,
        availableNodes: ['BodyEcu'],
        selectedEcuNode: 'BodyEcu',
        matchedWorkspaceEcuNode: true,
        inferredFd: false,
        effectiveFdEnabled: false,
        effectiveNominalBitrate: 500000,
        effectiveDataBitrate: null,
        rxFrameCount: 1,
        txFrameCount: 0,
        mappedSignalCount: 1,
        messages: [],
        remappedNames: [],
        findings,
        preserved: { otherChannels: [], preservedModules: [], diagnosticFrames: [] },
        files: [],
      },
      closeDbcDeltaUpdate: vi.fn(),
      confirmDbcChannelAddition: vi.fn(),
      confirmDbcDeltaUpdate: vi.fn(),
      setDbcDialogMode: vi.fn(),
      chooseDbcAddFile: vi.fn(),
      previewDbcChannelAddition: vi.fn(),
      setDbcAddChannelName: vi.fn(),
      setDbcAddDataBitrate: vi.fn(),
      setDbcAddDiffPath: vi.fn(),
      setDbcAddEcuNode: vi.fn(),
      setDbcAddFdMode: vi.fn(),
      setDbcAddNominalBitrate: vi.fn(),
      setDbcAddPath: vi.fn(),
      chooseDbcDeltaFile: vi.fn(),
      dbcDeltaDiffPath: '',
      dbcDeltaEcuNode: '',
      dbcDeltaPath: '',
      dbcDeltaPreview: null,
      dbcDeltaTargetChannel: '',
      previewDbcDeltaUpdate: vi.fn(),
      setDbcDeltaDiffPath: vi.fn(),
      setDbcDeltaEcuNode: vi.fn(),
      setDbcDeltaPath: vi.fn(),
      setDbcDeltaTargetChannel: vi.fn(),
    };
    return render(React.createElement(DbcDeltaHarness, { controller }));
  }

  test('attributes MODE_STATIC_CALLOUT blocker to workspace constraint instead of DBC frame/ECU input (zh-CN & en)', () => {
    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);
      const view = renderAddPaneWithFindings([workspaceFinding]);
      const banner = view.getByTestId('dbc-add-blocking-banner');
      expect(banner.getAttribute('data-blocker-kind')).toBe('workspace');
      expect(banner.textContent).toContain(
        translate('workflow.dbc.addBlockingBannerWorkspace', { count: 1 }),
      );
      expect(banner.textContent).not.toMatch(/>8B|ECU/i);
      cleanup();
    }
  });

  test('attributes DBC conflicts and mixed workspace + DBC blockers accurately (zh-CN & en)', () => {
    for (const lang of ['zh-CN', 'en']) {
      previewLanguage(lang);

      const dbcView = renderAddPaneWithFindings([dbcFrameFinding]);
      const dbcBanner = dbcView.getByTestId('dbc-add-blocking-banner');
      expect(dbcBanner.getAttribute('data-blocker-kind')).toBe('dbc');
      expect(dbcBanner.textContent).toContain(
        translate('workflow.dbc.addBlockingBanner', { count: 1 }),
      );
      cleanup();

      const mixedView = renderAddPaneWithFindings([workspaceFinding, dbcFrameFinding]);
      const mixedBanner = mixedView.getByTestId('dbc-add-blocking-banner');
      expect(mixedBanner.getAttribute('data-blocker-kind')).toBe('mixed');
      expect(mixedBanner.textContent).toContain(
        translate('workflow.dbc.addBlockingBannerMixed', { dbcCount: 1, workspaceCount: 1 }),
      );
      cleanup();
    }
  });
});

describe('Issue #1125 Item 7: App status bar aligns with Testbench environment and compiler state', () => {
  function makeDoctorTool(overrides) {
    return {
      id: 'compiler',
      settingsField: 'compiler',
      envVar: 'AUTOSAR_CC',
      required: true,
      status: 'ok',
      source: 'auto_discovered',
      resolvedPath: '/usr/bin/gcc',
      version: '13.2.0',
      rawVersionLine: 'gcc 13.2.0',
      remedy: null,
      detail: null,
      ...overrides,
    };
  }

  function makeAppController(overrides = {}) {
    const capabilities = mockCapabilities({
      hasWorkspace: true,
      nativeExecution: true,
      toolError: null,
      ...overrides.capabilities,
    });
    return withCommands({
      ...mockController(),
      workspace: mockWorkspace(),
      projection: mockProjection(),
      capabilities,
      executionReason: capabilities.nativeExecution
        ? (capabilities.toolError ?? '')
        : message('controller.execution.unsupported'),
      buildTarget: 'linux-x64-controlled-v1',
      doctorReport: overrides.doctorReport ?? null,
      ...overrides.rest,
    });
  }

  test('shows compiler-missing status and tooltip when compiler is explicitly missing (zh-CN & en)', () => {
    const compilerMissing = message('backend.workbench.compiler_required');
    for (const [lang, expectedMissing, forbiddenReady, forbiddenGeneric] of [
      ['zh-CN', '缺少编译器', '本机可运行', '运行环境异常'],
      ['en', 'Compiler missing', 'Runs on this computer', 'Environment blocked'],
    ]) {
      previewLanguage(lang);
      mockedWorkbenchController = makeAppController({
        capabilities: { nativeExecution: true, toolError: compilerMissing },
      });
      const view = render(React.createElement(App));
      const status = view.getByTestId('statusbar-native-status');
      expect(status.getAttribute('data-native-state')).toBe('compiler-missing');
      expect(status.textContent).toContain(expectedMissing);
      expect(status.textContent).not.toContain(forbiddenReady);
      expect(status.textContent).not.toContain(forbiddenGeneric);
      expect(status.getAttribute('title')).toBe(translate('backend.workbench.compiler_required'));
      cleanup();

      // Saved doctor report with missing compiler tool also maps to compiler-missing and surfaces remedy tooltip
      const compilerRemedy = message('backend.doctor.remedy_missing', {
        tool: 'C Compiler (GCC / Clang / MSVC)',
      });
      mockedWorkbenchController = makeAppController({
        capabilities: { nativeExecution: true, toolError: null },
        doctorReport: {
          overallStatus: 'blocked',
          checkedAtMs: Date.now(),
          durationMs: 15,
          target: 'linux-x64-controlled-v1',
          nativeTargetSupported: true,
          usingDraftOverrides: false,
          tools: [
            makeDoctorTool({
              id: 'compiler',
              status: 'missing',
              source: 'not_found',
              resolvedPath: null,
              version: null,
              rawVersionLine: null,
              remedy: compilerRemedy,
            }),
          ],
        },
      });
      const doctorView = render(React.createElement(App));
      const doctorStatus = doctorView.getByTestId('statusbar-native-status');
      expect(doctorStatus.getAttribute('data-native-state')).toBe('compiler-missing');
      expect(doctorStatus.textContent).toContain(expectedMissing);
      expect(doctorStatus.getAttribute('title')).toBe(
        translate('backend.doctor.remedy_missing', { tool: 'C Compiler (GCC / Clang / MSVC)' }),
      );
      cleanup();
    }
  });

  test('attributes generic blocked doctor reports without compiler evidence to environment-blocked, and restores native-ready once configured', () => {
    for (const [lang, expectedBlocked, forbiddenCompiler] of [
      ['zh-CN', '运行环境异常', '缺少编译器'],
      ['en', 'Environment blocked', 'Compiler missing'],
    ]) {
      previewLanguage(lang);
      mockedWorkbenchController = makeAppController({
        capabilities: { nativeExecution: true, toolError: null },
        doctorReport: {
          overallStatus: 'blocked',
          checkedAtMs: Date.now(),
          durationMs: 20,
          target: 'linux-x64-controlled-v1',
          nativeTargetSupported: true,
          usingDraftOverrides: false,
          tools: [],
        },
      });
      const blockedView = render(React.createElement(App));
      const blockedStatus = blockedView.getByTestId('statusbar-native-status');
      expect(blockedStatus.getAttribute('data-native-state')).toBe('environment-blocked');
      expect(blockedStatus.textContent).toContain(expectedBlocked);
      expect(blockedStatus.textContent).not.toContain(forbiddenCompiler);
      expect(blockedStatus.getAttribute('title')).toBe(translate('shell.doctor.overallBlocked'));
      cleanup();
    }

    // Once valid toolchain is configured, status bar restores native-ready
    for (const [lang, expectedReady] of [
      ['zh-CN', '本机可运行'],
      ['en', 'Runs on this computer'],
    ]) {
      previewLanguage(lang);
      mockedWorkbenchController = makeAppController({
        capabilities: {
          nativeExecution: true,
          toolError: null,
          executionTools: {
            compiler: '/usr/bin/gcc',
            objdump: '/usr/bin/objdump',
            git: '/usr/bin/git',
            python: '/usr/bin/python3',
            cmake: '/usr/bin/cmake',
            ninja: '/usr/bin/ninja',
          },
        },
        doctorReport: {
          overallStatus: 'ready',
          checkedAtMs: Date.now(),
          durationMs: 18,
          target: 'linux-x64-controlled-v1',
          nativeTargetSupported: true,
          usingDraftOverrides: false,
          tools: [],
        },
      });
      const readyView = render(React.createElement(App));
      const status = readyView.getByTestId('statusbar-native-status');
      expect(status.getAttribute('data-native-state')).toBe('ready');
      expect(status.textContent).toContain(expectedReady);
      expect(status.getAttribute('title')).toBeNull();
      cleanup();
    }
  });

  test('attributes non-compiler missing tools (e.g. cmake/ninja) to environment-blocked with real reason tooltip (zh-CN & en)', () => {
    const cmakeRemedy = message('backend.doctor.remedy_missing', { tool: 'CMake' });
    const ninjaInvalidError = message('backend.workbench.tool_path_invalid', {
      name: 'ninja',
      path: '/opt/missing/ninja',
    });
    const cmakeExecutionReason = message('backend.target.cmake_missing');

    for (const [lang, expectedBlocked, forbiddenCompiler] of [
      ['zh-CN', '运行环境异常', '缺少编译器'],
      ['en', 'Environment blocked', 'Compiler missing'],
    ]) {
      previewLanguage(lang);

      // Counterexample 1: compiler is present/ok while CMake is missing in saved doctorReport
      mockedWorkbenchController = makeAppController({
        capabilities: { nativeExecution: true, toolError: null },
        doctorReport: {
          overallStatus: 'blocked',
          checkedAtMs: Date.now(),
          durationMs: 19,
          target: 'linux-x64-controlled-v1',
          nativeTargetSupported: true,
          usingDraftOverrides: false,
          tools: [
            makeDoctorTool({ id: 'compiler', status: 'ok', resolvedPath: '/usr/bin/gcc' }),
            makeDoctorTool({
              id: 'cmake',
              settingsField: 'cmake',
              envVar: 'CMAKE',
              status: 'missing',
              source: 'not_found',
              resolvedPath: null,
              version: null,
              rawVersionLine: null,
              remedy: cmakeRemedy,
            }),
          ],
        },
      });
      const cmakeView = render(React.createElement(App));
      const cmakeStatus = cmakeView.getByTestId('statusbar-native-status');
      expect(cmakeStatus.getAttribute('data-native-state')).toBe('environment-blocked');
      expect(cmakeStatus.textContent).toContain(expectedBlocked);
      expect(cmakeStatus.textContent).not.toContain(forbiddenCompiler);
      expect(cmakeStatus.getAttribute('title')).toBe(
        translate('backend.doctor.remedy_missing', { tool: 'CMake' }),
      );
      cleanup();

      // Counterexample 2: compiler is present while Ninja path toolError is active (toolError takes tooltip priority)
      mockedWorkbenchController = makeAppController({
        capabilities: { nativeExecution: true, toolError: ninjaInvalidError },
        doctorReport: {
          overallStatus: 'blocked',
          checkedAtMs: Date.now(),
          durationMs: 19,
          target: 'linux-x64-controlled-v1',
          nativeTargetSupported: true,
          usingDraftOverrides: false,
          tools: [
            makeDoctorTool({ id: 'compiler', status: 'ok', resolvedPath: '/usr/bin/gcc' }),
            makeDoctorTool({
              id: 'ninja',
              settingsField: 'ninja',
              envVar: 'NINJA',
              required: false,
              status: 'missing',
              source: 'custom_override',
              resolvedPath: '/opt/missing/ninja',
              version: null,
              rawVersionLine: null,
              remedy: cmakeRemedy,
            }),
          ],
        },
      });
      const ninjaView = render(React.createElement(App));
      const ninjaStatus = ninjaView.getByTestId('statusbar-native-status');
      expect(ninjaStatus.getAttribute('data-native-state')).toBe('environment-blocked');
      expect(ninjaStatus.textContent).toContain(expectedBlocked);
      expect(ninjaStatus.textContent).not.toContain(forbiddenCompiler);
      expect(ninjaStatus.getAttribute('title')).toBe(
        translate('backend.workbench.tool_path_invalid', {
          name: 'ninja',
          path: '/opt/missing/ninja',
        }),
      );
      cleanup();

      // Counterexample 3: executionReason falls back in tooltip when toolError is null
      mockedWorkbenchController = makeAppController({
        capabilities: { nativeExecution: true, toolError: null },
        rest: { executionReason: cmakeExecutionReason },
      });
      const reasonView = render(React.createElement(App));
      const reasonStatus = reasonView.getByTestId('statusbar-native-status');
      expect(reasonStatus.getAttribute('data-native-state')).toBe('environment-blocked');
      expect(reasonStatus.textContent).toContain(expectedBlocked);
      expect(reasonStatus.textContent).not.toContain(forbiddenCompiler);
      expect(reasonStatus.getAttribute('title')).toBe(translate('backend.target.cmake_missing'));
      cleanup();
    }
  });

  test('ignores draft-override blocked doctor reports so unsaved settings drafts do not flip status bar to blocked', () => {
    for (const [lang, expectedReady] of [
      ['zh-CN', '本机可运行'],
      ['en', 'Runs on this computer'],
    ]) {
      previewLanguage(lang);
      mockedWorkbenchController = makeAppController({
        capabilities: { nativeExecution: true, toolError: null },
        doctorReport: {
          overallStatus: 'blocked',
          checkedAtMs: Date.now(),
          durationMs: 16,
          target: 'linux-x64-controlled-v1',
          nativeTargetSupported: true,
          usingDraftOverrides: true,
          tools: [
            makeDoctorTool({
              id: 'compiler',
              status: 'missing',
              source: 'custom_override',
              resolvedPath: '/nonexistent/gcc',
              version: null,
              rawVersionLine: null,
              remedy: message('backend.doctor.remedy_missing', {
                tool: 'C Compiler (GCC / Clang / MSVC)',
              }),
            }),
          ],
        },
      });
      const view = render(React.createElement(App));
      const status = view.getByTestId('statusbar-native-status');
      expect(status.getAttribute('data-native-state')).toBe('ready');
      expect(status.textContent).toContain(expectedReady);
      expect(status.getAttribute('title')).toBeNull();
      cleanup();
    }
  });

  test('keeps no-native-execution label when host OS does not support native execution', () => {
    previewLanguage('zh-CN');
    mockedWorkbenchController = makeAppController({
      capabilities: { nativeExecution: false, toolError: null },
    });
    const view = render(React.createElement(App));
    const status = view.getByTestId('statusbar-native-status');
    expect(status.getAttribute('data-native-state')).toBe('unsupported');
    expect(status.textContent).toContain('本机不可运行');
  });
});
