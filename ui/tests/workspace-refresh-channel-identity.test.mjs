// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useWorkbench } from '../src/app/useWorkbench';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { indexProjection } from '../src/features/views/model';
import { collectCanChannels } from '../src/features/views/model/canChannels';
import { previewLanguage, translate } from '../src/i18n';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';
import {
  installRefreshQueueWindowShims,
  makeAuthChannelsInspection,
  makeCanIfCtrlChain,
  makeClusterNodes,
  makeEcucObject,
  makeIntField,
  makeRefField,
  makeRxPduBinding,
  makeStandardDbcChannelList,
} from './support/refresh-queue-fixtures.mjs';

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  open: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    setTitle: vi.fn().mockResolvedValue(undefined),
    onCloseRequested: vi.fn().mockResolvedValue(() => {}),
    onResized: vi.fn().mockResolvedValue(undefined),
    isMaximized: vi.fn().mockResolvedValue(false),
    minimize: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: native.open, confirm: vi.fn() }));

installRefreshQueueWindowShims();

const CAN_CTRL_DEF = '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController';
const CAN_CTRL_ID_DEF = '/AUTOSAR/EcucDefs/Can/CanConfigSet/CanController/CanControllerId';
const FRAME_TRIG_DEF =
  '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToFrameTriggeringRef';
const PDU_TRIG_DEF =
  '/AUTOSAR/EcucDefs/EcuC/EcucConfigSet/EcucPduCollection/Pdu/SysTPduToPduTriggeringRef';

function makeControllerObj(objectId, shortName) {
  return makeEcucObject(objectId, `/Ecuc/Can/CanConfigSet/${shortName}`, shortName, CAN_CTRL_DEF, {
    sourceId: 's1',
  });
}

beforeEach(() => {
  previewLanguage('zh-CN');
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  native.invoke.mockReset();
  native.open.mockReset();
});

test('P1-3: never guesses clusterPath by CanControllerId or array index on reverse-ordered [B, A], conflicting candidates, or non-contiguous IDs', async () => {
  const c1Chain = makeCanIfCtrlChain(1, 'ctrl-1', 'Controller1');
  const c2Chain = makeCanIfCtrlChain(2, 'ctrl-2', 'Controller2');
  const rxB = makeRxPduBinding({
    rxId: 'canif-rx-b',
    rxName: 'RxB',
    pduId: 'ecuc-pdu-b',
    pduName: 'PduB',
    hrhId: c1Chain.hrhId,
    hrhPath: c1Chain.hrhPath,
    fieldPrefix: 'rxb',
  });
  const rxC2A = makeRxPduBinding({
    rxId: 'canif-rx-c2-a',
    rxName: 'RxC2A',
    pduId: 'ecuc-pdu-conflict-a',
    pduName: 'PduConflictA',
    hrhId: c2Chain.hrhId,
    hrhPath: c2Chain.hrhPath,
    fieldPrefix: 'rxc2a',
  });
  const rxC2B = makeRxPduBinding({
    rxId: 'canif-rx-c2-b',
    rxName: 'RxC2B',
    pduId: 'ecuc-pdu-b',
    pduName: 'PduB',
    hrhId: c2Chain.hrhId,
    hrhPath: c2Chain.hrhPath,
    fieldPrefix: 'rxc2b',
    includePduObject: false,
  });

  const projection = mockProjection({
    inputFingerprint: 'inst-p13:1',
    sources: [
      { sourceId: 's1', path: 'config/Ecuc.arxml', role: 'ecuc', readonly: false, sha256: 'sha1' },
    ],
    objects: [
      // Reverse cluster order: [ClusterB, ClusterA]
      ...makeClusterNodes('ClusterB', 'b'),
      ...makeClusterNodes('ClusterA', 'a'),
      // Controller (CanControllerId = 0) belongs to ClusterA, but has NO resolvable PDU trigger ref yet
      makeControllerObj('ctrl-0', 'Controller'),
      // Controller1 (CanControllerId = 1) has explicit trigger ref -> /Extract/ClusterB/Channel/Ft_B
      makeControllerObj('ctrl-1', 'Controller1'),
      // Controller2 (non-contiguous CanControllerId = 5) with conflicting refs to BOTH ClusterA & ClusterB
      makeControllerObj('ctrl-2', 'Controller2'),
      ...c1Chain.objects,
      ...rxB.objects,
      ...c2Chain.objects,
      ...rxC2A.objects,
      ...rxC2B.objects,
    ],
    fields: [
      makeIntField('f-id-0', 'ctrl-0', CAN_CTRL_ID_DEF, '0'),
      makeIntField('f-id-1', 'ctrl-1', CAN_CTRL_ID_DEF, '1'),
      makeIntField('f-id-2', 'ctrl-2', CAN_CTRL_ID_DEF, '5'),
      ...c1Chain.fields,
      ...rxB.fields,
      makeRefField(
        'f-pdub-trig',
        'ecuc-pdu-b',
        FRAME_TRIG_DEF,
        '/Extract/ClusterB/Channel/Ft_B',
        null,
        {
          dest: 'CAN-FRAME-TRIGGERING',
          lowerMultiplicity: 0,
        },
      ),
      ...c2Chain.fields,
      ...rxC2A.fields,
      makeRefField(
        'f-pduca-trig',
        'ecuc-pdu-conflict-a',
        FRAME_TRIG_DEF,
        '/Extract/ClusterA/Channel/Ft_A',
        null,
        { dest: 'CAN-FRAME-TRIGGERING', lowerMultiplicity: 0 },
      ),
      ...rxC2B.fields,
    ],
  });

  // 1) Before integrationInspection arrives:
  const lookup = indexProjection(projection);
  const { channelMap } = collectCanChannels(projection, null, lookup, []);
  const ctrl0 = channelMap.get('Controller');
  const ctrl1 = channelMap.get('Controller1');
  const ctrl2 = channelMap.get('Controller2');

  // Controller1 has unique explicit trigger ref -> resolves cleanly to ClusterB
  expect(ctrl1?.name).toBe('ClusterB');
  expect(ctrl1?.clusterPath).toBe('/Extract/ClusterB');
  expect(ctrl1?.identityUnresolved).toBe(false);

  // Controller (ID 0, belongs to A) MUST NOT be guessed as ClusterB (index 0) nor exposed as "Controller"!
  expect(ctrl0?.name).not.toBe('ClusterB');
  expect(ctrl0?.name).not.toBe('Controller');
  expect(ctrl0?.clusterPath).toBeNull();
  expect(ctrl0?.identityUnresolved).toBe(true);

  // Conflicting candidates + non-contiguous ID (5) MUST also remain unresolved with null clusterPath
  expect(ctrl2?.clusterPath).toBeNull();
  expect(ctrl2?.identityUnresolved).toBe(true);

  // Render CommunicationView while inspection is still null -> destructive/update actions on Controller MUST be disabled!
  const openDbcDeltaUpdate = vi.fn();
  const openCanChannelRemoval = vi.fn();
  const pendingController = mockController({
    native: false,
    workspace: mockWorkspace({ name: 'ReverseClusterEcu' }),
    projection,
    integrationInspection: null,
    openDbcDeltaUpdate,
    openCanChannelRemoval,
  });
  const view = render(React.createElement(CommunicationView, { controller: pendingController }));
  expect(view.queryByTestId('comm-channel-tab-Controller')).toBeNull();
  expect(view.getByTestId('comm-channel-tab-ClusterB')).toBeTruthy();
  // Active tab defaults to first channel (Controller -> unresolved neutral tab)
  expect(view.getByTestId('comm-dbc-delta-btn').hasAttribute('disabled')).toBe(true);
  expect(view.getByTestId('comm-remove-channel-btn').hasAttribute('disabled')).toBe(true);
  fireEvent.click(view.getByTestId('comm-dbc-delta-btn'));
  fireEvent.click(view.getByTestId('comm-remove-channel-btn'));
  expect(openDbcDeltaUpdate).not.toHaveBeenCalled();
  expect(openCanChannelRemoval).not.toHaveBeenCalled();

  // 2) Once authoritative integrationInspection arrives mapping Controller -> /Extract/ClusterA:
  const authoritativeInspection = makeAuthChannelsInspection([
    {
      controller: '/Ecuc/Can/CanConfigSet/Controller',
      physicalChannel: '/Extract/ClusterA/Channel',
      network: '/Extract/ClusterA',
      nominalBitrate: 500000,
      dataBitrate: null,
    },
    {
      controller: '/Ecuc/Can/CanConfigSet/Controller1',
      physicalChannel: '/Extract/ClusterB/Channel',
      network: '/Extract/ClusterB',
      nominalBitrate: 500000,
      dataBitrate: null,
    },
  ]);
  const resolvedController = mockController({
    ...pendingController,
    integrationInspection: authoritativeInspection,
  });
  view.rerender(React.createElement(CommunicationView, { controller: resolvedController }));

  expect(view.getByTestId('comm-channel-tab-ClusterA')).toBeTruthy();
  expect(view.getByTestId('comm-dbc-delta-btn').hasAttribute('disabled')).toBe(false);
  expect(view.getByTestId('comm-remove-channel-btn').hasAttribute('disabled')).toBe(false);
  fireEvent.click(view.getByTestId('comm-remove-channel-btn'));
  expect(openCanChannelRemoval).toHaveBeenCalledWith(
    expect.objectContaining({
      name: 'ClusterA',
      clusterPath: '/Extract/ClusterA',
    }),
  );
});

test('R3 P1-B: isolates display name from clusterPath across ClusterB-named, BodyCAN-named, and same-PDU dual-conflict controllers at UI + context-menu + action layers', async () => {
  // Verify exact zh-CN and EN copy for channelUnresolvedReason
  previewLanguage('zh-CN');
  expect(translate('editor.comm.channelUnresolvedReason')).toBe('尚未确认通道映射，无法更新或删除');
  previewLanguage('en');
  expect(translate('editor.comm.channelUnresolvedReason')).toBe(
    'Channel mapping is not yet confirmed; updates and removal are disabled.',
  );
  previewLanguage('zh-CN');

  const makeMultiClusterBase = ({ ctrl0Name, samePduConflictOnCtrl1 = false }) => {
    const c1Chain = makeCanIfCtrlChain(1, 'ctrl-1', 'Controller1');
    const rxB = makeRxPduBinding({
      rxId: 'canif-rx-b',
      rxName: 'RxB',
      pduId: 'ecuc-pdu-b',
      pduName: 'PduB',
      hrhId: c1Chain.hrhId,
      hrhPath: c1Chain.hrhPath,
      fieldPrefix: 'rxb',
    });
    const objects = [
      ...makeClusterNodes('ClusterB', 'b'),
      ...makeClusterNodes('ClusterA', 'a'),
      makeControllerObj('ctrl-0', ctrl0Name),
      makeControllerObj('ctrl-1', 'Controller1'),
      ...c1Chain.objects,
      ...rxB.objects,
    ];
    const fields = [
      ...c1Chain.fields,
      ...rxB.fields,
      makeRefField(
        'f-pdub-frame-trig',
        'ecuc-pdu-b',
        FRAME_TRIG_DEF,
        '/Extract/ClusterB/Channel/Ft_B',
        null,
        { dest: 'CAN-FRAME-TRIGGERING', lowerMultiplicity: 0 },
      ),
    ];
    if (samePduConflictOnCtrl1) {
      // Same global PDU also carries conflicting SysTPduToPduTriggeringRef -> ClusterA,
      // PLUS a second clean PDU on Controller1 pointing solely to ClusterB (must NOT unlock!).
      const rxBClean = makeRxPduBinding({
        rxId: 'canif-rx-b-clean',
        rxName: 'RxBClean',
        pduId: 'ecuc-pdu-b-clean',
        pduName: 'PduBClean',
        hrhId: c1Chain.hrhId,
        hrhPath: c1Chain.hrhPath,
        fieldPrefix: 'rxb2',
      });
      objects.push(...rxBClean.objects);
      fields.push(
        makeRefField(
          'f-pdub-pdu-trig-conflict',
          'ecuc-pdu-b',
          PDU_TRIG_DEF,
          '/Extract/ClusterA/Channel/Pt_A',
          null,
          { dest: 'PDU-TRIGGERING', lowerMultiplicity: 0 },
        ),
        ...rxBClean.fields,
        makeRefField(
          'f-pdub2-trig',
          'ecuc-pdu-b-clean',
          FRAME_TRIG_DEF,
          '/Extract/ClusterB/Channel/Ft_BClean',
          null,
          { dest: 'CAN-FRAME-TRIGGERING', lowerMultiplicity: 0 },
        ),
      );
    }
    return mockProjection({
      inputFingerprint: 'inst-r3p1b:1',
      sources: [
        { sourceId: 's1', path: 'config/Ecuc.arxml', role: 'ecuc', readonly: false, sha256: 's1' },
      ],
      objects,
      fields,
    });
  };

  // Variant 1 & 2: ctrl-0 named "ClusterB" and ctrl-0 named "BodyCAN"
  for (const ctrl0Name of ['ClusterB', 'BodyCAN']) {
    const proj = makeMultiClusterBase({ ctrl0Name, samePduConflictOnCtrl1: false });
    const lookup = indexProjection(proj);
    const { channelMap } = collectCanChannels(proj, null, lookup, []);
    const ctrl0 = channelMap.get(ctrl0Name);
    expect(ctrl0?.clusterPath).toBeNull();
    expect(ctrl0?.identityUnresolved).toBe(true);
    if (ctrl0Name === 'ClusterB') {
      expect(ctrl0?.name).not.toBe('ClusterB');
    }

    // UI toolbar + context menu disabled before inspection
    const openDbcDeltaUpdate = vi.fn();
    const openCanChannelRemoval = vi.fn();
    const view = render(
      React.createElement(CommunicationView, {
        controller: mockController({
          native: false,
          workspace: mockWorkspace({ name: 'MultiClusterEcu' }),
          projection: proj,
          integrationInspection: null,
          openDbcDeltaUpdate,
          openCanChannelRemoval,
        }),
      }),
    );
    expect(view.getByTestId('comm-dbc-delta-btn').hasAttribute('disabled')).toBe(true);
    expect(view.getByTestId('comm-remove-channel-btn').hasAttribute('disabled')).toBe(true);
    expect(view.getByTestId('comm-remove-channel-btn').getAttribute('title')).toBe(
      '尚未确认通道映射，无法更新或删除',
    );
    const tabEl = view.container.querySelector(`[data-channel-id="${ctrl0Name}"]`);
    expect(tabEl).toBeTruthy();
    fireEvent.contextMenu(tabEl);
    const menuDelta = document.querySelector(
      `[data-testid="comm-channel-menu-delta-${ctrl0?.name}"]`,
    );
    const menuRemove = document.querySelector(
      `[data-testid="comm-channel-menu-remove-${ctrl0?.name}"]`,
    );
    expect(menuDelta?.getAttribute('aria-disabled')).toBe('true');
    expect(menuRemove?.getAttribute('aria-disabled')).toBe('true');
    view.unmount();
  }

  // Variant 3: same-PDU dual conflicting Frame (ClusterB) + PDU (ClusterA) trigger refs on Controller1
  const conflictProj = makeMultiClusterBase({ ctrl0Name: 'BodyCAN', samePduConflictOnCtrl1: true });
  const conflictLookup = indexProjection(conflictProj);
  const { channelMap: conflictMap } = collectCanChannels(conflictProj, null, conflictLookup, []);
  const ctrl1Conflict = conflictMap.get('Controller1');
  expect(ctrl1Conflict?.clusterPath).toBeNull();
  expect(ctrl1Conflict?.identityUnresolved).toBe(true);

  // Action-layer independent blocking + no fallback to channels[0] (ClusterB) + unlock to ClusterA once authoritative mapping arrives!
  const inspectDeferred = Promise.withResolvers();
  const removalPreviewTargets = [];
  const currentCaps = () =>
    mockCapabilities({
      language: 'zh-CN',
      hasWorkspace: true,
      fingerprint: 'inst-r3p1b:1',
    });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-r3p1b:1',
    capabilities: currentCaps(),
    value,
  });

  const actionProj = makeMultiClusterBase({ ctrl0Name: 'ClusterB', samePduConflictOnCtrl1: false });
  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'ActionGuardEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') return reply(args, actionProj);
    if (command === 'inspect_integration') return inspectDeferred.promise;
    if (command === 'list_dbc_channels') return reply(args, makeStandardDbcChannelList());
    if (command === 'preview_can_channel_removal') {
      removalPreviewTargets.push(args.request?.clusterPath);
      return reply(args, {
        channelName: args.request?.clusterPath?.split('/').at(-1) ?? '',
        clusterPath: args.request?.clusterPath ?? '',
        revision: 'rem-rev-1',
        remainingChannels: 1,
        canApply: true,
        summary: { removedFrames: 1, removedSignals: 2, removedSignalGroups: 0, removedObjects: 5 },
        preserved: { otherChannels: ['ClusterB'], gatewayRoutesRemoved: 0 },
        files: [],
        diagnostics: [],
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/r3p1b.autra');
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-r3p1b:1'));

  // Direct action-layer calls BEFORE authoritative inspection arrives MUST block ctrl-0 (named ClusterB)
  // even when caller omits identityUnresolved flag!
  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'ClusterB',
      name: 'ClusterB',
      clusterPath: null,
      physicalChannelPath: null,
      adjacentChannel: null,
    });
  });
  expect(removalPreviewTargets).toHaveLength(0);

  await act(async () => {
    await result.current.openDbcDeltaUpdate('ClusterB', 'delta');
  });
  expect(result.current.dbcDeltaTargetChannel).not.toBe('/Extract/ClusterB');

  // Unmatched explicit target name in delta mode MUST NEVER fall back to channels[0] (/Extract/ClusterB)
  await act(async () => {
    await result.current.openDbcDeltaUpdate('BodyCAN', 'delta');
  });
  expect(result.current.dbcDeltaTargetChannel).toBe('');

  // Authoritative inspection arrives mapping ctrl-0 (/Ecuc/Can/CanConfigSet/ClusterB) -> /Extract/ClusterA
  await act(async () => {
    inspectDeferred.resolve(
      reply(
        { fingerprint: 'inst-r3p1b:1' },
        makeAuthChannelsInspection([
          {
            controller: '/Ecuc/Can/CanConfigSet/ClusterB',
            physicalChannel: '/Extract/ClusterA/Channel',
            network: '/Extract/ClusterA',
            nominalBitrate: 500000,
            dataBitrate: null,
          },
          {
            controller: '/Ecuc/Can/CanConfigSet/Controller1',
            physicalChannel: '/Extract/ClusterB/Channel',
            network: '/Extract/ClusterB',
            nominalBitrate: 500000,
            dataBitrate: null,
          },
        ]),
      ),
    );
    await Promise.resolve();
  });
  await waitFor(() => expect(result.current.integrationInspection).not.toBeNull());

  // Now both actions for ctrl-0 precisely target /Extract/ClusterA
  await act(async () => {
    await result.current.openDbcDeltaUpdate('/Extract/ClusterA', 'delta');
  });
  expect(result.current.dbcDeltaTargetChannel).toBe('/Extract/ClusterA');

  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'ClusterB',
      name: 'ClusterA',
      clusterPath: '/Extract/ClusterA',
      physicalChannelPath: '/Extract/ClusterA/Channel',
      adjacentChannel: 'ClusterB',
    });
  });
  expect(removalPreviewTargets).toEqual(['/Extract/ClusterA']);
});

test('R4 #1: single PDU with multiple stale unmatched explicit trigger refs permanently locks controller despite a second clean PDU, while same-field edge never double-counts', async () => {
  const c0Chain = makeCanIfCtrlChain(0, 'ctrl-0', 'Controller0', { lowerMultiplicity: 0 });
  const c1Chain = makeCanIfCtrlChain(1, 'ctrl-1', 'Controller1', { lowerMultiplicity: 0 });
  const rxA = makeRxPduBinding({
    rxId: 'canif-rx-a',
    rxName: 'RxA',
    pduId: 'ecuc-pdu-a',
    pduName: 'PduA',
    hrhId: c0Chain.hrhId,
    hrhPath: c0Chain.hrhPath,
    fieldPrefix: 'rxa',
    lowerMultiplicity: 0,
  });
  const rxBStale = makeRxPduBinding({
    rxId: 'canif-rx-b-stale-dual',
    rxName: 'RxBStaleDual',
    pduId: 'ecuc-pdu-b-stale-dual',
    pduName: 'PduBStaleDual',
    hrhId: c1Chain.hrhId,
    hrhPath: c1Chain.hrhPath,
    fieldPrefix: 'rxb1',
    lowerMultiplicity: 0,
  });
  const rxBClean = makeRxPduBinding({
    rxId: 'canif-rx-b-clean',
    rxName: 'RxBClean',
    pduId: 'ecuc-pdu-b-clean',
    pduName: 'PduBClean',
    hrhId: c1Chain.hrhId,
    hrhPath: c1Chain.hrhPath,
    fieldPrefix: 'rxb2',
    lowerMultiplicity: 0,
  });

  const proj = mockProjection({
    inputFingerprint: 'inst-r4-1:1',
    sources: [
      { sourceId: 's1', path: 'config/Ecuc.arxml', role: 'ecuc', readonly: false, sha256: 's1' },
    ],
    objects: [
      ...makeClusterNodes('ClusterB', 'b'),
      ...makeClusterNodes('ClusterA', 'a'),
      makeEcucObject('ft-a-clean', '/Extract/ClusterA/Channel/Ft_AClean', 'Ft_AClean', null, {
        sourceId: 's1',
        parentId: 'phys-a',
        kind: 'CAN-FRAME-TRIGGERING',
      }),
      makeControllerObj('ctrl-0', 'Controller0'),
      makeControllerObj('ctrl-1', 'Controller1'),
      ...c0Chain.objects,
      ...rxA.objects,
      ...c1Chain.objects,
      ...rxBStale.objects,
      ...rxBClean.objects,
    ],
    fields: [
      // Controller0 has ONE single explicit trigger ref + matching projection edge for SAME fieldId -> resolves cleanly to ClusterA!
      ...c0Chain.fields,
      ...rxA.fields,
      makeRefField(
        'f-pdua-trig',
        'ecuc-pdu-a',
        FRAME_TRIG_DEF,
        '/Extract/ClusterA/Channel/Ft_AClean',
        'ft-a-clean',
        { lowerMultiplicity: 0 },
      ),
      // Controller1 PDU #1 has TWO stale unmatched explicit trigger refs -> MUST permanently lock Controller1!
      ...c1Chain.fields,
      ...rxBStale.fields,
      makeRefField(
        'f-pdub1-frame-stale',
        'ecuc-pdu-b-stale-dual',
        FRAME_TRIG_DEF,
        '/Old/ClusterB/Channel/Ft_B',
        null,
        { lowerMultiplicity: 0 },
      ),
      makeRefField(
        'f-pdub1-pdu-stale',
        'ecuc-pdu-b-stale-dual',
        PDU_TRIG_DEF,
        '/Old/ClusterA/Channel/Pt_A',
        null,
        { lowerMultiplicity: 0 },
      ),
      // Controller1 PDU #2 points cleanly to ClusterB -> MUST NOT unlock Controller1!
      ...rxBClean.fields,
      makeRefField(
        'f-pdub2-frame-clean',
        'ecuc-pdu-b-clean',
        FRAME_TRIG_DEF,
        '/Extract/ClusterB/Channel/Ft_BClean',
        null,
        { lowerMultiplicity: 0 },
      ),
    ],
    references: [
      {
        objectId: 'ecuc-pdu-a',
        fieldId: 'f-pdua-trig',
        targetId: 'ft-a-clean',
        dest: 'CAN-FRAME-TRIGGERING',
      },
    ],
  });

  const lookup = indexProjection(proj);
  const { channelMap } = collectCanChannels(proj, null, lookup, []);
  const ctrl0 = channelMap.get('Controller0');
  const ctrl1 = channelMap.get('Controller1');

  // Same-field edge on Controller0 did NOT double-count -> cleanly resolves to ClusterA
  expect(ctrl0?.clusterPath).toBe('/Extract/ClusterA');
  expect(ctrl0?.identityUnresolved).toBe(false);
  // Dual stale unmatched trigger refs on Controller1 PDU #1 locked Controller1 despite clean PDU #2
  expect(ctrl1?.clusterPath).toBeNull();
  expect(ctrl1?.identityUnresolved).toBe(true);

  // UI toolbar + context menu disabled on Controller1
  const view = render(
    React.createElement(CommunicationView, {
      controller: mockController({
        native: false,
        workspace: mockWorkspace({ name: 'DualStaleRefEcu' }),
        projection: proj,
        integrationInspection: null,
      }),
    }),
  );
  const ctrl1Tab = view.container.querySelector('[data-channel-id="Controller1"]');
  expect(ctrl1Tab).toBeTruthy();
  fireEvent.click(ctrl1Tab);
  expect(view.getByTestId('comm-dbc-delta-btn').hasAttribute('disabled')).toBe(true);
  expect(view.getByTestId('comm-remove-channel-btn').hasAttribute('disabled')).toBe(true);
  fireEvent.contextMenu(ctrl1Tab);
  const menuDelta = document.querySelector(
    `[data-testid="comm-channel-menu-delta-${ctrl1?.name}"]`,
  );
  const menuRemove = document.querySelector(
    `[data-testid="comm-channel-menu-remove-${ctrl1?.name}"]`,
  );
  expect(menuDelta?.getAttribute('aria-disabled')).toBe('true');
  expect(menuRemove?.getAttribute('aria-disabled')).toBe('true');
  view.unmount();

  // Action-layer blocking: 0 removal preflight calls & 0 erroneous ClusterB preselection
  let removalPreviewCalls = 0;
  let listChannelsCalls = 0;
  const currentCaps = () =>
    mockCapabilities({ language: 'zh-CN', hasWorkspace: true, fingerprint: 'inst-r4-1:1' });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-r4-1:1',
    capabilities: currentCaps(),
    value,
  });
  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'DualStaleRefEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') return reply(args, proj);
    if (command === 'inspect_integration') return new Promise(() => {});
    if (command === 'list_dbc_channels') {
      listChannelsCalls += 1;
      return reply(args, makeStandardDbcChannelList());
    }
    if (command === 'preview_can_channel_removal') {
      removalPreviewCalls += 1;
      return reply(args, null);
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/r4-1.autra');
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-r4-1:1'));

  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'Controller1',
      name: 'Controller1',
      clusterPath: null,
    });
    await result.current.openDbcDeltaUpdate('Controller1', 'delta');
  });
  expect(removalPreviewCalls).toBe(0);
  expect(listChannelsCalls).toBe(0);
  expect(result.current.dbcDeltaTargetChannel).not.toBe('/Extract/ClusterB');
});

test('R4 #2: action layer prefers authoritative liveChannel.clusterPath on verbatim replay and rejects conflicting or unresolved stale clusterPath with zero IPC calls', async () => {
  const proj = mockProjection({
    inputFingerprint: 'inst-r4-2:1',
    sources: [
      { sourceId: 's1', path: 'config/Ecuc.arxml', role: 'ecuc', readonly: false, sha256: 's1' },
    ],
    objects: [
      ...makeClusterNodes('ClusterB', 'b'),
      ...makeClusterNodes('ClusterA', 'a'),
      makeControllerObj('ctrl-0', 'ClusterB'),
      makeControllerObj('ctrl-1', 'Controller1'),
    ],
    fields: [],
  });

  const inspectDeferred = Promise.withResolvers();
  const removalPreviewTargets = [];
  let listChannelsCalls = 0;

  const currentCaps = () =>
    mockCapabilities({ language: 'zh-CN', hasWorkspace: true, fingerprint: 'inst-r4-2:1' });
  const reply = (args, value) => ({
    inputFingerprint: args?.fingerprint ?? 'inst-r4-2:1',
    capabilities: currentCaps(),
    value,
  });

  native.invoke.mockImplementation(async (command, args = {}) => {
    if (command === 'workbench_capabilities') return currentCaps();
    if (command === 'open_member_project') {
      return reply(args, mockWorkspace({ name: 'AuthActionPathEcu', integrationCandidate: true }));
    }
    if (command === 'project_projection') return reply(args, proj);
    if (command === 'inspect_integration') return inspectDeferred.promise;
    if (command === 'list_dbc_channels') {
      listChannelsCalls += 1;
      return reply(args, makeStandardDbcChannelList());
    }
    if (command === 'preview_can_channel_removal') {
      removalPreviewTargets.push(args.request?.clusterPath);
      return reply(args, {
        channelName: args.request?.clusterPath?.split('/').at(-1) ?? '',
        clusterPath: args.request?.clusterPath ?? '',
        revision: 'rem-r4-2',
        remainingChannels: 1,
        canApply: true,
        summary: { removedFrames: 1, removedSignals: 2, removedSignalGroups: 0, removedObjects: 4 },
        preserved: { otherChannels: ['ClusterB'], gatewayRoutesRemoved: 0 },
        files: [],
        diagnostics: [],
      });
    }
    return reply(args, null);
  });

  const { result } = renderHook(() => useWorkbench());
  await waitFor(() => expect(result.current.capabilities).not.toBeNull());
  await act(async () => {
    await result.current.openMemberProjectPath('/workspace/r4-2.autra');
  });
  await waitFor(() => expect(result.current.projection?.inputFingerprint).toBe('inst-r4-2:1'));

  // 1) While unresolved, passing a stale non-empty clusterPath MUST NOT bypass blocking (0 IPC calls!)
  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'ClusterB',
      name: 'ClusterB',
      clusterPath: '/Extract/ClusterB',
    });
    await result.current.openDbcDeltaUpdate('ClusterB', 'delta');
  });
  expect(removalPreviewTargets).toHaveLength(0);
  expect(listChannelsCalls).toBe(0);

  // 2) Authoritative mapping arrives: controller "ClusterB" -> /Extract/ClusterA, "Controller1" -> /Extract/ClusterB
  await act(async () => {
    inspectDeferred.resolve(
      reply(
        { fingerprint: 'inst-r4-2:1' },
        makeAuthChannelsInspection([
          {
            controller: '/Ecuc/Can/CanConfigSet/ClusterB',
            physicalChannel: '/Extract/ClusterA/Channel',
            network: '/Extract/ClusterA',
            nominalBitrate: 500000,
            dataBitrate: null,
          },
          {
            controller: '/Ecuc/Can/CanConfigSet/Controller1',
            physicalChannel: '/Extract/ClusterB/Channel',
            network: '/Extract/ClusterB',
            nominalBitrate: 500000,
            dataBitrate: null,
          },
        ]),
      ),
    );
    await Promise.resolve();
  });
  await waitFor(() => expect(result.current.integrationInspection).not.toBeNull());

  // 3) Verbatim replay of controller-id calls MUST resolve strictly to /Extract/ClusterA (never ClusterB)
  await act(async () => {
    await result.current.openDbcDeltaUpdate('ClusterB', 'delta');
  });
  expect(result.current.dbcDeltaTargetChannel).toBe('/Extract/ClusterA');

  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'ClusterB',
      name: 'ClusterB',
      clusterPath: null,
    });
  });
  expect(removalPreviewTargets).toEqual(['/Extract/ClusterA']);

  // 4) Passing a conflicting clusterPath (/Extract/ClusterB for id "ClusterB") MUST be rejected with 0 IPC calls
  const listCallsBeforeConflict = listChannelsCalls;
  await act(async () => {
    await result.current.openCanChannelRemoval({
      id: 'ClusterB',
      name: 'ClusterB',
      clusterPath: '/Extract/ClusterB',
    });
  });
  expect(removalPreviewTargets).toEqual(['/Extract/ClusterA']);
  expect(listChannelsCalls).toBe(listCallsBeforeConflict);

  // 5) Legitimate explicit full clusterPath (/Extract/ClusterB) and add-channel flow remain intact
  await act(async () => {
    await result.current.openDbcDeltaUpdate('/Extract/ClusterB', 'delta');
  });
  expect(result.current.dbcDeltaTargetChannel).toBe('/Extract/ClusterB');

  await act(async () => {
    await result.current.openDbcDeltaUpdate(undefined, 'add');
  });
  expect(result.current.dbcDialogMode).toBe('add');
});
