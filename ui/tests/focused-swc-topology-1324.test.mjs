// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const tauriMock = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: tauriMock.invoke }));

import { previewLanguage } from '../src/i18n';
import { TooltipProvider } from '../src/shared/ui';
import { SchedulingView } from '../src/features/views/SchedulingView';
import {
  buildAssemblyViewModel,
  buildFocusedTopologyModel,
  computeDisambiguationPaths,
  moveTopologyNavFocus,
  resolveAssemblyLayoutTier,
  resolveTopologyOrientation,
  selectVisiblePeers,
} from '../src/features/views/model';
import {
  mockCapabilities,
  mockController,
  mockProjection,
  mockWorkspace,
} from './support/workbench-state.mjs';

const IF_SR = '/Interfaces/DataIf';
const IF_CS = '/Interfaces/ServiceIf';
const COMP = '/Vehicle/TopComp';

const resizeObservers = new Set();

function installControllableResizeObserver() {
  globalThis.ResizeObserver = class {
    constructor(cb) {
      this._cb = cb;
      this._targets = new Set();
      resizeObservers.add(this);
    }
    observe(target) {
      this._targets.add(target);
    }
    unobserve(target) {
      this._targets.delete(target);
    }
    disconnect() {
      this._targets.clear();
      resizeObservers.delete(this);
    }
    trigger() {
      this._cb([], this);
    }
  };
}

function setElementRectWidth(el, width, height = 600) {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      width,
      height,
      toJSON: () => ({}),
    }),
  });
}

function triggerAllResizeObservers() {
  act(() => {
    for (const ro of resizeObservers) ro.trigger();
    window.dispatchEvent(new Event('resize'));
  });
}

function getTabbableElements(container) {
  const selector =
    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]';
  return Array.from(container.querySelectorAll(selector)).filter((el) => el.tabIndex === 0);
}

function makeBaseInterfaces() {
  return [
    {
      path: IF_SR,
      kind: 'SENDER-RECEIVER-INTERFACE',
      members: [
        {
          path: `${IF_SR}/Value`,
          dataType: '/DataTypes/uint16',
          queued: false,
          arguments: [],
          errors: [],
        },
      ],
    },
    {
      path: IF_CS,
      kind: 'CLIENT-SERVER-INTERFACE',
      members: [
        {
          path: `${IF_CS}/Invoke`,
          dataType: null,
          queued: false,
          arguments: [],
          errors: [],
        },
      ],
    },
  ];
}

function renderAssembly(assemblyProjection, controllerOverrides = {}) {
  const c = mockController({
    workspace: mockWorkspace({ name: 'TopoTestEcu' }),
    capabilities: mockCapabilities({ hasWorkspace: true, canUndo: true, canRedo: true }),
    projection: mockProjection({ objects: [] }),
    assemblyProjection,
    schedFocus: { tab: 'assembly' },
    ...controllerOverrides,
  });
  const view = render(
    React.createElement(
      TooltipProvider,
      null,
      React.createElement(SchedulingView, { controller: c }),
    ),
  );
  return { view, controller: c };
}

beforeEach(() => {
  previewLanguage('zh-CN');
  resizeObservers.clear();
  installControllableResizeObserver();
});

afterEach(() => {
  cleanup();
  previewLanguage('system');
  resizeObservers.clear();
  vi.restoreAllMocks();
});

describe('#1324 Slice 2: Focused 1-Hop SWC Topology pure model & algorithms', () => {
  test('computeDisambiguationPaths finds minimal unique parent segments and leaves unique shortNames null', () => {
    const map = computeDisambiguationPaths([
      '/Body/LeftDoor/DoorCtrl',
      '/Body/RightDoor/DoorCtrl',
      '/Body/UniqueModule',
      '/Body/Front/Left/Lamp',
      '/Body/Rear/Left/Lamp',
    ]);
    expect(map.get('/Body/LeftDoor/DoorCtrl')).toBe('LeftDoor');
    expect(map.get('/Body/RightDoor/DoorCtrl')).toBe('RightDoor');
    expect(map.get('/Body/UniqueModule')).toBeNull();
    expect(map.get('/Body/Front/Left/Lamp')).toBe('Front/Left');
    expect(map.get('/Body/Rear/Left/Lamp')).toBe('Rear/Left');
  });

  test('layout tier and topology orientation thresholds follow exact 1180 / 820 / 520 px contracts', () => {
    expect(resolveAssemblyLayoutTier(null)).toBe('wide-split');
    expect(resolveAssemblyLayoutTier(1440)).toBe('wide-split');
    expect(resolveAssemblyLayoutTier(1180)).toBe('wide-split');
    expect(resolveAssemblyLayoutTier(1179)).toBe('medium-tabs');
    expect(resolveAssemblyLayoutTier(1034)).toBe('medium-tabs');
    expect(resolveAssemblyLayoutTier(821)).toBe('medium-tabs');
    expect(resolveAssemblyLayoutTier(820)).toBe('drawer-tabs');
    expect(resolveAssemblyLayoutTier(640)).toBe('drawer-tabs');

    expect(resolveTopologyOrientation(null)).toBe('horizontal');
    expect(resolveTopologyOrientation(520)).toBe('horizontal');
    expect(resolveTopologyOrientation(519)).toBe('vertical');
    expect(resolveTopologyOrientation(420)).toBe('vertical');
  });

  test('moveTopologyNavFocus moves across columns in horizontal mode and linearly in vertical mode', () => {
    const grid = {
      columns: [['in-1', 'in-2'], ['edge-in-1'], ['center'], ['edge-out-1'], ['out-1', 'out-2']],
    };
    expect(moveTopologyNavFocus(grid, 'in-1', 'ArrowDown', 'horizontal')).toBe('in-2');
    expect(moveTopologyNavFocus(grid, 'in-1', 'ArrowRight', 'horizontal')).toBe('edge-in-1');
    expect(moveTopologyNavFocus(grid, 'edge-in-1', 'ArrowRight', 'horizontal')).toBe('center');
    expect(moveTopologyNavFocus(grid, 'center', 'End', 'horizontal')).toBe('out-2');
    expect(moveTopologyNavFocus(grid, 'out-2', 'Home', 'horizontal')).toBe('in-1');
    expect(moveTopologyNavFocus(grid, 'in-2', 'ArrowDown', 'vertical')).toBe('edge-in-1');
    expect(moveTopologyNavFocus(grid, 'edge-in-1', 'ArrowUp', 'vertical')).toBe('in-2');
  });
});

describe('#1324 Slice 2 Mandatory Counterexamples (S2-01 .. S2-05)', () => {
  test('S2-01: same-type same-shortName left/right door instances — keyboard-only selection, search, focus & back never cross-wire', () => {
    const LEFT_DOOR = '/Body/LeftDoor/DoorCtrl';
    const RIGHT_DOOR = '/Body/RightDoor/DoorCtrl';
    const CENTRAL = '/Body/CentralLock';
    const DOOR_TYPE = '/Application/DoorControllerType';
    const CENTRAL_TYPE = '/Application/CentralLockType';

    const projection = {
      revision: 's2-01-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: CENTRAL, file: 'comp.arxml', typePath: CENTRAL_TYPE },
        { composition: COMP, path: LEFT_DOOR, file: 'comp.arxml', typePath: DOOR_TYPE },
        { composition: COMP, path: RIGHT_DOOR, file: 'comp.arxml', typePath: DOOR_TYPE },
      ],
      types: [
        {
          path: DOOR_TYPE,
          file: 'types.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: true,
          instances: [LEFT_DOOR, RIGHT_DOOR],
        },
        {
          path: CENTRAL_TYPE,
          file: 'types.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [CENTRAL],
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports: [
        {
          endpoint: { context: CENTRAL, port: `${CENTRAL_TYPE}/P_LockCmd` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/CentralToLeft`, `${COMP}/CentralToRight`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: LEFT_DOOR, port: `${DOOR_TYPE}/R_LockCmd` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/CentralToLeft`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: LEFT_DOOR, port: `${DOOR_TYPE}/P_DoorState` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: RIGHT_DOOR, port: `${DOOR_TYPE}/R_LockCmd` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/CentralToRight`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: RIGHT_DOOR, port: `${DOOR_TYPE}/P_DoorState` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
      ],
      connectors: [
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/CentralToLeft`,
          composition: COMP,
          delegation: false,
          from: { context: CENTRAL, port: `${CENTRAL_TYPE}/P_LockCmd` },
          to: { context: LEFT_DOOR, port: `${DOOR_TYPE}/R_LockCmd` },
        },
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/CentralToRight`,
          composition: COMP,
          delegation: false,
          from: { context: CENTRAL, port: `${CENTRAL_TYPE}/P_LockCmd` },
          to: { context: RIGHT_DOOR, port: `${DOOR_TYPE}/R_LockCmd` },
        },
      ],
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    const { view } = renderAssembly(projection);
    const railItems = Array.from(view.container.querySelectorAll('[data-rail-item="true"]'));
    expect(railItems).toHaveLength(3);

    // Single Tab entry in rail (strict DOM tabIndex === 0 check, not raw attribute string)
    expect(getTabbableElements(view.getByTestId('asm-rail-list'))).toHaveLength(1);

    const leftDoorBtn = railItems.find((el) => el.dataset.instanceGroup === LEFT_DOOR);
    const rightDoorBtn = railItems.find((el) => el.dataset.instanceGroup === RIGHT_DOOR);
    expect(leftDoorBtn.getAttribute('aria-label')).toContain('DoorCtrl');
    expect(leftDoorBtn.getAttribute('aria-label')).toContain('DoorControllerType');
    expect(leftDoorBtn.getAttribute('aria-label')).toContain('LeftDoor');
    expect(rightDoorBtn.getAttribute('aria-label')).toContain('DoorCtrl');
    expect(rightDoorBtn.getAttribute('aria-label')).toContain('DoorControllerType');
    expect(rightDoorBtn.getAttribute('aria-label')).toContain('RightDoor');

    // Keyboard-only navigation in rail: focus first item -> ArrowDown -> ArrowDown -> Enter on RightDoor
    railItems[0].focus();
    fireEvent.keyDown(railItems[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(leftDoorBtn);
    fireEvent.keyDown(leftDoorBtn, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(rightDoorBtn);
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });

    // Center focus node MUST be strictly RIGHT_DOOR, never LEFT_DOOR
    const focusNode = view.getByTestId('topo-focus-node');
    expect(focusNode.dataset.focusContext).toBe(RIGHT_DOOR);
    expect(focusNode.getAttribute('aria-label')).toContain('RightDoor');

    // Connection list shows ONLY CentralToRight, never CentralToLeft
    const routeRows = Array.from(view.container.querySelectorAll('[data-connector-row]'));
    expect(routeRows.map((r) => r.dataset.connectorRow)).toEqual([`${COMP}/CentralToRight`]);

    // Jump to CentralLock via peer focus button, then Back returns strictly to RIGHT_DOOR
    const focusPeerBtn = view.container.querySelector(`[data-focus-peer-context="${CENTRAL}"]`);
    fireEvent.click(focusPeerBtn);
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(CENTRAL);

    // On CentralLock, both LeftDoor and RightDoor appear as distinct disambiguated outgoing peers
    const peerNodes = Array.from(view.container.querySelectorAll('[data-peer-context]'));
    const leftPeer = peerNodes.find((el) => el.dataset.peerContext === LEFT_DOOR);
    const rightPeer = peerNodes.find((el) => el.dataset.peerContext === RIGHT_DOOR);
    expect(leftPeer.getAttribute('aria-label')).toContain('LeftDoor');
    expect(rightPeer.getAttribute('aria-label')).toContain('RightDoor');

    // Click Back -> returns strictly to RIGHT_DOOR, never LEFT_DOOR
    fireEvent.click(view.getByTestId('topo-focus-back-btn'));
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(RIGHT_DOOR);

    // Rail search for RightDoor isolates strictly RightDoor
    fireEvent.change(view.getByTestId('asm-left-search'), { target: { value: 'RightDoor' } });
    const filteredRail = Array.from(view.container.querySelectorAll('[data-rail-item="true"]'));
    expect(filteredRail.map((el) => el.dataset.instanceGroup)).toEqual([RIGHT_DOOR]);
  });

  test('S2-02: 100 ports + 8 peers + 2-hop exclusion — capped 1-hop aggregation, controlled DOM, and 100th port searchable & expandable', () => {
    const HUB = `${COMP}/Hub`;
    const HUB_TYPE = '/Application/HubType';
    const PEER_TYPE = '/Application/PeerType';
    const TWO_HOP = `${COMP}/TwoHopRemote`;

    const instances = [{ composition: COMP, path: HUB, file: 'comp.arxml', typePath: HUB_TYPE }];
    const ports = [];
    const connectors = [];

    // 8 direct outgoing peers (exceeding cap of 5) + 1 two-hop neighbor connected only to Peer_01
    for (let p = 1; p <= 8; p += 1) {
      const peerPath = `${COMP}/Peer_${String(p).padStart(2, '0')}`;
      instances.push({
        composition: COMP,
        path: peerPath,
        file: 'comp.arxml',
        typePath: PEER_TYPE,
      });
      ports.push({
        endpoint: { context: peerPath, port: `${PEER_TYPE}/R_InA` },
        composition: COMP,
        direction: 'R',
        interface: IF_SR,
        specs: [],
        connections: [`${COMP}/Link_${p}_A`],
        readOnlyReason: null,
      });
      ports.push({
        endpoint: { context: peerPath, port: `${PEER_TYPE}/R_InB` },
        composition: COMP,
        direction: 'R',
        interface: IF_SR,
        specs: [],
        connections: [`${COMP}/Link_${p}_B`],
        readOnlyReason: null,
      });
    }
    instances.push({ composition: COMP, path: TWO_HOP, file: 'comp.arxml', typePath: PEER_TYPE });
    ports.push({
      endpoint: { context: `${COMP}/Peer_01`, port: `${PEER_TYPE}/P_Relay` },
      composition: COMP,
      direction: 'P',
      interface: IF_SR,
      specs: [],
      connections: [`${COMP}/Peer1ToTwoHop`, `${COMP}/Peer1ToPeer2`],
      readOnlyReason: null,
    });
    ports.push({
      endpoint: { context: TWO_HOP, port: `${PEER_TYPE}/R_TwoHopIn` },
      composition: COMP,
      direction: 'R',
      interface: IF_SR,
      specs: [],
      connections: [`${COMP}/Peer1ToTwoHop`],
      readOnlyReason: null,
    });

    // 100 ports on Hub: first 16 connected (2 per peer across 8 peers), remaining 84 unconnected (including P_Port_100)
    for (let i = 1; i <= 100; i += 1) {
      const portName = `P_Port_${String(i).padStart(3, '0')}`;
      const portPath = `${HUB_TYPE}/${portName}`;
      const connectedConns = [];
      if (i <= 16) {
        const peerIdx = Math.ceil(i / 2);
        const peerPath = `${COMP}/Peer_${String(peerIdx).padStart(2, '0')}`;
        const slot = i % 2 === 1 ? 'A' : 'B';
        const connPath = `${COMP}/Link_${peerIdx}_${slot}`;
        connectedConns.push(connPath);
        connectors.push({
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: connPath,
          composition: COMP,
          delegation: false,
          from: { context: HUB, port: portPath },
          to: { context: peerPath, port: `${PEER_TYPE}/R_In${slot}` },
        });
      }
      ports.push({
        endpoint: { context: HUB, port: portPath },
        composition: COMP,
        direction: 'P',
        interface: IF_SR,
        specs: [],
        connections: connectedConns,
        readOnlyReason: null,
      });
    }

    // Add 2-hop edge and peer-to-peer edge that MUST be excluded from Hub's 1-hop topology
    connectors.push(
      {
        interface: IF_SR,
        interfaceKind: 'SENDER-RECEIVER-INTERFACE',
        path: `${COMP}/Peer1ToTwoHop`,
        composition: COMP,
        delegation: false,
        from: { context: `${COMP}/Peer_01`, port: `${PEER_TYPE}/P_Relay` },
        to: { context: TWO_HOP, port: `${PEER_TYPE}/R_TwoHopIn` },
      },
      {
        interface: IF_SR,
        interfaceKind: 'SENDER-RECEIVER-INTERFACE',
        path: `${COMP}/Peer1ToPeer2`,
        composition: COMP,
        delegation: false,
        from: { context: `${COMP}/Peer_01`, port: `${PEER_TYPE}/P_Relay` },
        to: { context: `${COMP}/Peer_02`, port: `${PEER_TYPE}/R_InA` },
      },
    );

    const projection = {
      revision: 's2-02-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances,
      types: [
        {
          path: HUB_TYPE,
          file: 'types.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [HUB],
        },
        {
          path: PEER_TYPE,
          file: 'types.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: true,
          instances: instances.slice(1).map((i) => i.path),
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports,
      connectors,
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    const { view } = renderAssembly(projection);
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(HUB);

    // 1. Strict 1-hop: TwoHopRemote MUST NOT appear; Peer1ToPeer2 MUST NOT appear
    expect(view.container.querySelector(`[data-peer-context="${TWO_HOP}"]`)).toBeNull();

    // 2. Cap of 5 peers initially + "另有 3 个对端" button, NO 100 radial wires or 100 port pins
    const renderedPeers = view.container.querySelectorAll('[data-peer-context]');
    expect(renderedPeers).toHaveLength(5);
    expect(view.getByTestId('topo-more-outgoing-btn').textContent).toContain('3');

    const renderedEdges = view.container.querySelectorAll('[data-edge-id]');
    expect(renderedEdges).toHaveLength(5);
    // Each aggregated edge shows ×2 (not 2 separate wires)
    expect(renderedEdges[0].textContent).toContain('×2');

    // No 100 individual port rows mounted in default collapsed state
    expect(view.container.querySelectorAll('[data-port-key]').length).toBe(0);

    // Strict single Tab stop inside topology graph region (counting ALL native focusable elements with el.tabIndex === 0)
    expect(getTabbableElements(view.getByTestId('topo-graph-region'))).toHaveLength(1);

    // 3. Search for hidden Peer_08 promotes it without losing data
    fireEvent.change(view.getByTestId('topo-search-input'), { target: { value: 'Peer_08' } });
    expect(view.container.querySelector(`[data-peer-context="${COMP}/Peer_08"]`)).toBeTruthy();

    // 4. Search for 100th port P_Port_100 -> hit chip appears -> click expands and locates P_Port_100
    fireEvent.change(view.getByTestId('topo-search-input'), { target: { value: 'P_Port_100' } });
    const hitBtn = view.getByTestId('topo-port-hit-P_Port_100');
    expect(hitBtn).toBeTruthy();
    fireEvent.click(hitBtn);
    expect(view.getByTestId('topo-port-row-P_Port_100')).toBeTruthy();
  });

  test('S2-03: S/R + C/S + forward/reverse delegation + same-peer bidirectional + self-loop + unresolved — exact flowDirection matching', () => {
    const CENTER = `${COMP}/Center`;
    const PEER_A = `${COMP}/PeerA`;
    const PEER_B = `${COMP}/PeerB`;
    const T_CENTER = '/Application/CenterType';
    const T_PEER = '/Application/PeerType';

    const projection = {
      revision: 's2-03-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: CENTER, file: 'c.arxml', typePath: T_CENTER },
        { composition: COMP, path: PEER_A, file: 'c.arxml', typePath: T_PEER },
        { composition: COMP, path: PEER_B, file: 'c.arxml', typePath: T_PEER },
      ],
      types: [
        {
          path: T_CENTER,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [CENTER],
        },
        {
          path: T_PEER,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: true,
          instances: [PEER_A, PEER_B],
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports: [
        // Center ports
        {
          endpoint: { context: CENTER, port: `${T_CENTER}/R_SrIn` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_CENTER}/P_SrOut` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_CENTER}/R_CsClient` },
          composition: COMP,
          direction: 'R',
          interface: IF_CS,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_CENTER}/P_CsServer` },
          composition: COMP,
          direction: 'P',
          interface: IF_CS,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_CENTER}/P_DelSrOut` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_CENTER}/R_DelSrIn` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_CENTER}/P_DelCsSrv` },
          composition: COMP,
          direction: 'P',
          interface: IF_CS,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_CENTER}/R_DelCsCli` },
          composition: COMP,
          direction: 'R',
          interface: IF_CS,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_CENTER}/P_LoopOut` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_CENTER}/R_LoopIn` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        // PeerA ports (bidirectional S/R + C/S server with Center)
        {
          endpoint: { context: PEER_A, port: `${T_PEER}/P_SrToCenter` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: PEER_A, port: `${T_PEER}/R_SrFromCenter` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: PEER_A, port: `${T_PEER}/P_CsSrv` },
          composition: COMP,
          direction: 'P',
          interface: IF_CS,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        // PeerB port (C/S client calling Center server)
        {
          endpoint: { context: PEER_B, port: `${T_PEER}/R_CsCli` },
          composition: COMP,
          direction: 'R',
          interface: IF_CS,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        // Boundary ports (4 delegation combinations: SR-P, SR-R, CS-P, CS-R)
        {
          endpoint: { context: COMP, port: `${COMP}/P_ExtSrOut` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: COMP, port: `${COMP}/R_ExtSrIn` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: COMP, port: `${COMP}/P_ExtCsIn` },
          composition: COMP,
          direction: 'P',
          interface: IF_CS,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: COMP, port: `${COMP}/R_ExtCsOut` },
          composition: COMP,
          direction: 'R',
          interface: IF_CS,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
      ],
      connectors: [
        // 1. Assembly S/R incoming from PeerA
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/Asm_PeerA_To_Center_SR`,
          composition: COMP,
          delegation: false,
          from: { context: PEER_A, port: `${T_PEER}/P_SrToCenter` },
          to: { context: CENTER, port: `${T_CENTER}/R_SrIn` },
        },
        // 2. Assembly S/R outgoing to PeerA (same peer, opposite direction — MUST NOT merge into double arrow)
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/Asm_Center_To_PeerA_SR`,
          composition: COMP,
          delegation: false,
          from: { context: CENTER, port: `${T_CENTER}/P_SrOut` },
          to: { context: PEER_A, port: `${T_PEER}/R_SrFromCenter` },
        },
        // 3. Assembly C/S outgoing to PeerA (same peer, different interfaceKind — MUST NOT merge with S/R)
        {
          interface: IF_CS,
          interfaceKind: 'CLIENT-SERVER-INTERFACE',
          path: `${COMP}/Asm_Center_Calls_PeerA`,
          composition: COMP,
          delegation: false,
          from: { context: CENTER, port: `${T_CENTER}/R_CsClient` },
          to: { context: PEER_A, port: `${T_PEER}/P_CsSrv` },
        },
        // 4. Assembly C/S incoming from PeerB
        {
          interface: IF_CS,
          interfaceKind: 'CLIENT-SERVER-INTERFACE',
          path: `${COMP}/Asm_PeerB_Calls_Center`,
          composition: COMP,
          delegation: false,
          from: { context: PEER_B, port: `${T_PEER}/R_CsCli` },
          to: { context: CENTER, port: `${T_CENTER}/P_CsServer` },
        },
        // 5. Delegation S/R boundary P-Port: flowDirection='right-to-left' (inner -> outer = outgoing!)
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/Del_SrOut`,
          composition: COMP,
          delegation: true,
          from: { context: COMP, port: `${COMP}/P_ExtSrOut` },
          to: { context: CENTER, port: `${T_CENTER}/P_DelSrOut` },
        },
        // 6. Delegation S/R boundary R-Port: flowDirection='left-to-right' (outer -> inner = incoming!)
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/Del_SrIn`,
          composition: COMP,
          delegation: true,
          from: { context: COMP, port: `${COMP}/R_ExtSrIn` },
          to: { context: CENTER, port: `${T_CENTER}/R_DelSrIn` },
        },
        // 7. Delegation C/S boundary P-Port: flowDirection='left-to-right' (outer caller -> inner server = incoming!)
        {
          interface: IF_CS,
          interfaceKind: 'CLIENT-SERVER-INTERFACE',
          path: `${COMP}/Del_CsIn`,
          composition: COMP,
          delegation: true,
          from: { context: COMP, port: `${COMP}/P_ExtCsIn` },
          to: { context: CENTER, port: `${T_CENTER}/P_DelCsSrv` },
        },
        // 8. Delegation C/S boundary R-Port: flowDirection='right-to-left' (inner client -> outer server = outgoing!)
        {
          interface: IF_CS,
          interfaceKind: 'CLIENT-SERVER-INTERFACE',
          path: `${COMP}/Del_CsOut`,
          composition: COMP,
          delegation: true,
          from: { context: COMP, port: `${COMP}/R_ExtCsOut` },
          to: { context: CENTER, port: `${T_CENTER}/R_DelCsCli` },
        },
        // 9. Self-loop
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/SelfLoop`,
          composition: COMP,
          delegation: false,
          from: { context: CENTER, port: `${T_CENTER}/P_LoopOut` },
          to: { context: CENTER, port: `${T_CENTER}/R_LoopIn` },
        },
        // 10. Unresolved endpoint (missing port on unknown peer)
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/BrokenLink`,
          composition: COMP,
          delegation: false,
          from: { context: CENTER, port: `${T_CENTER}/P_SrOut` },
          to: { context: `${COMP}/Ghost`, port: '/Missing/R_Ghost' },
        },
      ],
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    // Pure model verification
    const asmModel = buildAssemblyViewModel(projection, null, COMP);
    const topo = buildFocusedTopologyModel(asmModel, {
      delegationMode: false,
      focusInstancePath: CENTER,
      focusBoundaryPortKey: null,
    });
    expect(topo).not.toBeNull();

    // Render verification of DOM arrows, sides, and labels
    const { view } = renderAssembly(projection);
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(CENTER);

    // PeerA incoming S/R vs PeerA outgoing S/R vs PeerA outgoing C/S are 3 separate directed edges
    const edgeInPeerASr = view.getByTestId('topo-edge-incoming-SR-assembly-PeerA');
    const edgeOutPeerASr = view.getByTestId('topo-edge-outgoing-SR-assembly-PeerA');
    const edgeOutPeerACs = view.getByTestId('topo-edge-outgoing-CS-assembly-PeerA');
    const edgeInPeerBCs = view.getByTestId('topo-edge-incoming-CS-assembly-PeerB');

    expect(edgeInPeerASr.dataset.edgeArrow).toBe('peer-to-focus');
    expect(edgeOutPeerASr.dataset.edgeArrow).toBe('focus-to-peer');
    expect(edgeOutPeerACs.dataset.edgeArrow).toBe('focus-to-peer');
    expect(edgeOutPeerACs.textContent).toContain('调用');
    expect(edgeInPeerBCs.dataset.edgeArrow).toBe('peer-to-focus');
    expect(edgeInPeerBCs.textContent).toContain('调用');

    // All 4 delegation edges strictly follow flowDirection (NOT raw from -> to!)
    const delSrIn = view.getByTestId('topo-edge-incoming-SR-delegation-TopComp');
    const delSrOut = view.getByTestId('topo-edge-outgoing-SR-delegation-TopComp');
    const delCsIn = view.getByTestId('topo-edge-incoming-CS-delegation-TopComp');
    const delCsOut = view.getByTestId('topo-edge-outgoing-CS-delegation-TopComp');

    expect(delSrIn.dataset.edgeArrow).toBe('peer-to-focus');
    expect(delSrOut.dataset.edgeArrow).toBe('focus-to-peer');
    expect(delCsIn.dataset.edgeArrow).toBe('peer-to-focus');
    expect(delCsOut.dataset.edgeArrow).toBe('focus-to-peer');
    expect(delCsOut.textContent).toContain('调用');

    // Self-loop and Unresolved groups
    expect(view.getByTestId('topo-self-loop-group')).toBeTruthy();
    const unresolvedGroup = view.getByTestId('topo-unresolved-group');
    expect(unresolvedGroup.textContent).toContain('端点未解析');
    const unresolvedEdge = unresolvedGroup.querySelector('[data-edge-arrow="unresolved"]');
    expect(unresolvedEdge).toBeTruthy();
    // Unresolved edge MUST NOT draw a directional arrowhead path in topology or connection list
    expect(unresolvedEdge.querySelector('.asm-topo-wire-arrow')).toBeNull();
    const brokenRow = view.container.querySelector(`[data-connector-row="${COMP}/BrokenLink"]`);
    expect(brokenRow).toBeTruthy();
    expect(brokenRow.getAttribute('data-connector-resolved')).toBe('false');
    expect(brokenRow.querySelector('[data-route-arrow="none"]')).toBeTruthy();
    expect(brokenRow.textContent).toContain('端点未解析');
  });

  test('S2-04: drop to blank with ONLY 1 valid candidate — opens target picker without blind connect; Esc cancels with zero edits/undo', async () => {
    const SRC = `${COMP}/Producer`;
    const DST = `${COMP}/Consumer`;
    const T_SRC = '/Application/ProducerType';
    const T_DST = '/Application/ConsumerType';

    const projection = {
      revision: 's2-04-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: SRC, file: 'c.arxml', typePath: T_SRC },
        { composition: COMP, path: DST, file: 'c.arxml', typePath: T_DST },
      ],
      types: [
        {
          path: T_SRC,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [SRC],
        },
        {
          path: T_DST,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [DST],
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports: [
        {
          endpoint: { context: SRC, port: `${T_SRC}/P_Out` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: DST, port: `${T_DST}/R_In` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
      ],
      connectors: [],
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    const loadCandidatesMock = vi.fn().mockResolvedValue([
      {
        endpoint: { context: DST, port: `${T_DST}/R_In` },
        status: 'connectable',
        objectPath: '',
        reason: null,
      },
    ]);
    const previewMock = vi.fn();
    const applyMock = vi.fn();

    const { view, controller } = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', instancePath: SRC },
      loadAssemblyCandidates: loadCandidatesMock,
      previewAssemblyChange: previewMock,
      applyAssemblyChange: applyMock,
    });

    // Zero-connection state shows focus + "查看未连接端口" with zero fake peers
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(SRC);
    expect(view.getByTestId('topo-zero-connections')).toBeTruthy();
    expect(view.container.querySelectorAll('[data-peer-context]')).toHaveLength(0);

    // Open unconnected ports, drag P_Out and drop onto blank canvas
    fireEvent.click(view.getByTestId('topo-view-unconnected-btn'));
    const portRow = view.getByTestId('topo-port-row-P_Out');
    fireEvent.dragStart(portRow, {
      dataTransfer: { setData: () => {}, getData: () => `${SRC}::${T_SRC}/P_Out` },
    });
    expect(view.getByTestId('topo-drag-active')).toBeTruthy();

    fireEvent.drop(view.getByTestId('topo-blank-dropzone'), {
      dataTransfer: { getData: () => `${SRC}::${T_SRC}/P_Out` },
    });

    // Candidate picker opens with heading "选择连接目标" and lists the single valid candidate
    await waitFor(() => expect(loadCandidatesMock).toHaveBeenCalledTimes(1));
    expect(view.getByTestId('asm-composer-heading').textContent).toContain('选择连接目标');
    await waitFor(() =>
      expect(
        view.getByTestId('asm-right-port-Consumer-R_In').getAttribute('data-candidate-status'),
      ).toBe('connectable'),
    );

    // CRITICAL: Even with ONLY 1 valid candidate, NEVER auto-connect or auto-select!
    expect(view.queryByTestId('asm-connect-action-bar')).toBeNull();
    expect(applyMock).not.toHaveBeenCalled();
    expect(previewMock).not.toHaveBeenCalled();

    // Press Esc -> cancels picker cleanly with zero edits & zero undo history
    fireEvent.keyDown(view.getByTestId('port-assembly-panel'), { key: 'Escape' });
    expect(view.getByTestId('asm-candidates-drawer').closest('[data-open]')?.dataset.open).toBe(
      'false',
    );
    expect(applyMock).not.toHaveBeenCalled();
    expect(previewMock).not.toHaveBeenCalled();
    expect(controller.changes).toHaveLength(0);

    // Second Esc collapses expanded unconnected ports panel
    fireEvent.keyDown(view.getByTestId('port-assembly-panel'), { key: 'Escape' });
    expect(view.getByTestId('topo-expanded-panel').closest('[data-open]')?.dataset.open).toBe(
      'false',
    );

    // Re-open unconnected ports purely by keyboard -> reach "从此端口连接" via ArrowRight -> Enter
    const focusNodeEl = view.getByTestId('topo-focus-node');
    focusNodeEl.focus();
    fireEvent.keyDown(focusNodeEl, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(view.getByTestId('topo-view-unconnected-btn'));
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });

    const firstUnconnectedTrigger = view
      .getByTestId('topo-port-row-P_Out')
      .querySelector('[data-topo-expanded-item="true"]');
    firstUnconnectedTrigger.focus();
    fireEvent.keyDown(firstUnconnectedTrigger, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(view.getByTestId('topo-connect-from-P_Out'));
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });

    expect(view.getByTestId('asm-composer-heading').textContent).toContain('选择连接目标');
    expect(document.activeElement).toBe(view.getByTestId('asm-right-search'));
    expect(applyMock).not.toHaveBeenCalled();

    // Read-only mode: browsing stays interactive, connect action disabled with reason
    const roProjection = {
      ...projection,
      readOnlyReason: '只读示例工程',
    };
    cleanup();
    const ro = renderAssembly(roProjection, {
      schedFocus: { tab: 'assembly', instancePath: SRC },
    });
    fireEvent.click(ro.view.getByTestId('topo-view-unconnected-btn'));
    const roConnectBtn = ro.view.getByTestId('topo-connect-from-P_Out');
    expect(roConnectBtn.disabled).toBe(true);
    expect(roConnectBtn.closest('.disabled-tooltip-wrap')?.dataset.disabledReason).toContain(
      '只读',
    );
  });

  test('S2-05: 4-tier responsive reflow (1440 split -> 1080 toggle -> 720 drawer -> <520 vertical) preserves focus & selection with zero drift', () => {
    const A = `${COMP}/SensorA`;
    const B = `${COMP}/ControllerB`;
    const C = `${COMP}/ActuatorC`;
    const T = '/Application/SwcType';

    const projection = {
      revision: 's2-05-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: A, file: 'c.arxml', typePath: T },
        { composition: COMP, path: B, file: 'c.arxml', typePath: T },
        { composition: COMP, path: C, file: 'c.arxml', typePath: T },
      ],
      types: [
        {
          path: T,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: true,
          instances: [A, B, C],
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports: [
        {
          endpoint: { context: A, port: `${T}/P_Out` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/AtoB`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: B, port: `${T}/R_In` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/AtoB`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: B, port: `${T}/P_Cmd` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/BtoC`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: C, port: `${T}/R_Cmd` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/BtoC`],
          readOnlyReason: null,
        },
      ],
      connectors: [
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/AtoB`,
          composition: COMP,
          delegation: false,
          from: { context: A, port: `${T}/P_Out` },
          to: { context: B, port: `${T}/R_In` },
        },
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/BtoC`,
          composition: COMP,
          delegation: false,
          from: { context: B, port: `${T}/P_Cmd` },
          to: { context: C, port: `${T}/R_Cmd` },
        },
      ],
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    const { view } = renderAssembly(projection);
    const panel = view.getByTestId('port-assembly-panel');

    // 1. 1440x900 tree collapsed -> W = 1394px (wide-split: both topology & list visible side-by-side)
    setElementRectWidth(panel, 1394);
    triggerAllResizeObservers();
    expect(panel.dataset.layoutTier).toBe('wide-split');
    expect(view.getByTestId('asm-topology-panel')).toBeTruthy();
    expect(view.getByTestId('asm-connectors-detail-section')).toBeTruthy();
    expect(view.queryByTestId('asm-surface-toggle')).toBeNull();

    // Select connector BtoC from Connection List -> expands matching edge in Topology & highlights pair
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(B);
    fireEvent.click(view.getByTestId('asm-route-select-BtoC'));
    expect(view.getByTestId('topo-pair-row-BtoC').className).toContain('is-highlighted');

    // 2. Tree expanded at 1440 or 1080x720 default -> W = 1034px (medium-tabs: toggle defaults to topology)
    setElementRectWidth(panel, 1034);
    triggerAllResizeObservers();
    expect(panel.dataset.layoutTier).toBe('medium-tabs');
    expect(view.getByTestId('asm-surface-toggle')).toBeTruthy();
    expect(view.getByTestId('asm-topology-panel')).toBeTruthy();
    expect(view.queryByTestId('asm-connectors-detail-section')).toBeNull();
    // Focus instance & highlighted pair preserved across reflow!
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(B);
    expect(view.getByTestId('topo-pair-row-BtoC').className).toContain('is-highlighted');

    // Switch to Connections tab and back -> exact selection preserved
    fireEvent.click(view.getByTestId('asm-surface-list'));
    expect(view.getByTestId('asm-connectors-detail-section')).toBeTruthy();
    expect(
      view.container.querySelector(`[data-connector-row="${COMP}/BtoC"]`)?.className,
    ).toContain('is-highlighted');
    fireEvent.click(view.getByTestId('asm-surface-topology'));
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(B);
    expect(view.getByTestId('topo-pair-row-BtoC').className).toContain('is-highlighted');

    // 3. Narrow <= 820px -> drawer-tabs + topology canvas < 520px -> vertical orientation
    setElementRectWidth(panel, 720);
    const canvas = view.getByTestId('topo-blank-dropzone');
    setElementRectWidth(canvas, 460);
    triggerAllResizeObservers();
    expect(panel.dataset.layoutTier).toBe('drawer-tabs');
    expect(view.getByTestId('asm-topology-panel').dataset.topologyOrientation).toBe('vertical');
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(B);
    expect(view.getByTestId('topo-pair-row-BtoC').className).toContain('is-highlighted');

    // 4. Return to 1440 wide-split -> side-by-side restored with exact same focus & selection
    setElementRectWidth(panel, 1394);
    setElementRectWidth(canvas, 620);
    triggerAllResizeObservers();
    expect(panel.dataset.layoutTier).toBe('wide-split');
    expect(view.getByTestId('asm-topology-panel').dataset.topologyOrientation).toBe('horizontal');
    expect(view.getByTestId('asm-connectors-detail-section')).toBeTruthy();
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(B);
    expect(view.getByTestId('topo-pair-row-BtoC').className).toContain('is-highlighted');
  });

  test('selectVisiblePeers preserves stable path order and promotes pinned or searched peers beyond cap', () => {
    const peers = Array.from({ length: 8 }, (_, idx) => ({
      id: `peer::outgoing::/C/P${idx}`,
      side: 'outgoing',
      contextPath: `/C/P${idx}`,
      shortName: `P${idx}`,
      typeName: 'T',
      typePath: '/T',
      disambiguationPath: null,
      accessibleName: `P${idx} (T)`,
      isBoundary: false,
      edges: [],
      totalConnections: 1,
    }));
    const capped = selectVisiblePeers(peers, {
      expanded: false,
      limit: 5,
      pinnedPeerContexts: new Set(['/C/P7']),
    });
    expect(capped.visible.map((p) => p.shortName)).toEqual(['P0', 'P1', 'P2', 'P3', 'P4', 'P7']);
    expect(capped.hiddenCount).toBe(2);
  });

  const makeR3Projection = (revision, ports, connectors) => {
    const SRC = `${COMP}/SourceSwc`;
    const DST = `${COMP}/TargetSwc`;
    const T_SRC = '/Application/SourceType';
    const T_DST = '/Application/TargetType';
    return {
      SRC,
      DST,
      T_SRC,
      T_DST,
      projection: {
        revision,
        readOnlyReason: null,
        compositions: [COMP],
        instances: [
          { composition: COMP, path: SRC, file: 'c.arxml', typePath: T_SRC },
          { composition: COMP, path: DST, file: 'c.arxml', typePath: T_DST },
        ],
        types: [
          {
            path: T_SRC,
            file: 's.arxml',
            kind: 'APPLICATION-SW-COMPONENT-TYPE',
            supportsMultipleInstantiation: false,
            instances: [SRC],
          },
          {
            path: T_DST,
            file: 'd.arxml',
            kind: 'APPLICATION-SW-COMPONENT-TYPE',
            supportsMultipleInstantiation: false,
            instances: [DST],
          },
        ],
        interfaces: makeBaseInterfaces(),
        ports: ports(SRC, DST, T_SRC, T_DST),
        connectors: connectors(SRC, DST, T_SRC, T_DST),
        tasks: [],
        events: [],
        timingSources: [],
        generationDiagnostics: [],
      },
    };
  };

  const mkPort = (context, port, direction, connections = [], readOnlyReason = null) => ({
    endpoint: { context, port },
    composition: COMP,
    direction,
    interface: IF_SR,
    specs: [],
    connections,
    readOnlyReason,
  });

  const mkConn = (name, fromCtx, fromPort, toCtx, toPort) => ({
    interface: IF_SR,
    interfaceKind: 'SENDER-RECEIVER-INTERFACE',
    path: `${COMP}/${name}`,
    composition: COMP,
    delegation: false,
    from: { context: fromCtx, port: fromPort },
    to: { context: toCtx, port: toPort },
  });

  test('R3 F-01: writable project with readOnlyReason connected origin port keeps strict single tabIndex===0 and non-blocking Arrow roving across DisabledTooltip', () => {
    const { SRC, projection } = makeR3Projection(
      'r3-f01-rev',
      (S, D, TS, TD) => [
        mkPort(S, `${TS}/P_Locked`, 'P', [`${COMP}/ConnLocked`], '源端口定义位于只读 ARXML 文件'),
        mkPort(S, `${TS}/P_Open`, 'P', [`${COMP}/ConnOpen`]),
        mkPort(D, `${TD}/R_In1`, 'R', [`${COMP}/ConnLocked`]),
        mkPort(D, `${TD}/R_In2`, 'R', [`${COMP}/ConnOpen`]),
      ],
      (S, D, TS, TD) => [
        mkConn('ConnLocked', S, `${TS}/P_Locked`, D, `${TD}/R_In1`),
        mkConn('ConnOpen', S, `${TS}/P_Open`, D, `${TD}/R_In2`),
      ],
    );

    const loadCandidatesMock = vi.fn().mockResolvedValue([]);
    const { view } = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', instancePath: SRC },
      loadAssemblyCandidates: loadCandidatesMock,
    });

    // Expand outgoing aggregated edge to TargetSwc (2 rows: ConnLocked with readOnly origin + ConnOpen)
    fireEvent.click(view.getByTestId('topo-edge-outgoing-SR-assembly-TargetSwc'));
    const expandedList = view.getByTestId('topo-expanded-list');
    expect(getTabbableElements(expandedList)).toHaveLength(1);

    const row0Trigger = view
      .getByTestId('topo-pair-row-ConnLocked')
      .querySelector('[data-topo-expanded-item="true"]');
    const row1Trigger = view
      .getByTestId('topo-pair-row-ConnOpen')
      .querySelector('[data-topo-expanded-item="true"]');
    const connectLockedBtn = view.getByTestId('topo-connect-from-P_Locked');
    const connectLockedWrap = connectLockedBtn.closest('.disabled-tooltip-wrap');
    const disconnectLockedBtn = view.getByTestId('topo-disconnect-ConnLocked');

    expect(connectLockedBtn.disabled).toBe(true);
    expect(connectLockedBtn.hasAttribute('tabindex')).toBe(false);
    expect(connectLockedWrap).toBeTruthy();
    expect(disconnectLockedBtn.disabled).toBe(false);

    // col=0 -> ArrowRight -> col=1 (.disabled-tooltip-wrap): strict single tabIndex === 0 (NEVER 2!)
    row0Trigger.focus();
    fireEvent.keyDown(row0Trigger, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(connectLockedWrap);
    expect(connectLockedWrap.tabIndex).toBe(0);
    expect(connectLockedBtn.hasAttribute('tabindex')).toBe(false);
    expect(getTabbableElements(expandedList)).toHaveLength(1);

    // Space / Enter on disabled wrapper blocks scroll & activation without querying candidates
    const spaceEv = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    connectLockedWrap.dispatchEvent(spaceEv);
    expect(spaceEv.defaultPrevented).toBe(true);
    expect(loadCandidatesMock).not.toHaveBeenCalled();

    // col=1 (.disabled-tooltip-wrap) -> ArrowRight -> col=2 (enabled Disconnect button!)
    fireEvent.keyDown(connectLockedWrap, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(disconnectLockedBtn);
    expect(getTabbableElements(expandedList)).toHaveLength(1);

    // col=2 -> ArrowLeft -> col=1 -> ArrowLeft -> col=0
    fireEvent.keyDown(disconnectLockedBtn, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(connectLockedWrap);
    expect(getTabbableElements(expandedList)).toHaveLength(1);
    fireEvent.keyDown(connectLockedWrap, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(row0Trigger);

    // col=1 (.disabled-tooltip-wrap) -> ArrowDown -> moves cleanly to row 1 col=0
    fireEvent.keyDown(row0Trigger, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(connectLockedWrap);
    fireEvent.keyDown(connectLockedWrap, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(row1Trigger);
    expect(getTabbableElements(expandedList)).toHaveLength(1);
  });

  test('R3 F-02: toggleComposer and triggerFocusWire filter readOnlyReason ports and <760px top-toggle Esc restores focus without dropping to BODY', async () => {
    const { SRC, T_SRC, projection } = makeR3Projection(
      'r3-f02-rev',
      (S, D, TS, TD) => [
        mkPort(COMP, `${COMP}/P_BoundLocked`, 'P', [], '边界端口只读'),
        mkPort(S, `${TS}/P_FirstLocked`, 'P', [`${COMP}/ConnLocked`], '首个源端口只读'),
        mkPort(S, `${TS}/P_SecondWritable`, 'P'),
        mkPort(D, `${TD}/R_In`, 'R', [`${COMP}/ConnLocked`]),
      ],
      (S, D, TS, TD) => [mkConn('ConnLocked', S, `${TS}/P_FirstLocked`, D, `${TD}/R_In`)],
    );

    const loadCandidatesMock = vi.fn().mockResolvedValue([]);
    const { view } = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', instancePath: SRC },
      loadAssemblyCandidates: loadCandidatesMock,
    });

    const panel = view.getByTestId('port-assembly-panel');
    setElementRectWidth(panel, 1394);
    triggerAllResizeObservers();

    // 1. triggerFocusWire on ConnLocked (from port has readOnlyReason): highlights/expands edge ONLY, never opens composer or locks read-only port
    const connRow = view.container.querySelector(`[data-connector-row="${COMP}/ConnLocked"]`);
    fireEvent.click(connRow.querySelector('[data-conn-col="1"]'));
    expect(view.getByTestId('topo-pair-row-ConnLocked').className).toContain('is-highlighted');
    expect(view.getByTestId('asm-connect-port-toggle-btn').getAttribute('aria-expanded')).toBe(
      'false',
    );
    expect(loadCandidatesMock).not.toHaveBeenCalled();

    // 2. Delegation mode with read-only activeBoundaryPort: toggleComposer must NOT lock read-only boundary port
    fireEvent.click(view.getByTestId('asm-mode-delegation'));
    fireEvent.click(view.getByTestId('asm-connect-port-toggle-btn'));
    expect(loadCandidatesMock).not.toHaveBeenCalled();
    fireEvent.click(view.getByTestId('asm-connect-port-toggle-btn'));

    // 3. Assembly mode: toggleComposer skips read-only P_FirstLocked and auto-locks writable P_SecondWritable + focuses candidate search
    fireEvent.click(view.getByTestId('asm-mode-assembly'));
    setElementRectWidth(panel, 720);
    triggerAllResizeObservers();
    const toggleBtn = view.getByTestId('asm-connect-port-toggle-btn');
    fireEvent.click(toggleBtn);
    await waitFor(() => expect(loadCandidatesMock).toHaveBeenCalledTimes(1));
    expect(loadCandidatesMock.mock.calls[0][0].from.port).toBe(`${T_SRC}/P_SecondWritable`);
    expect(view.queryByTestId('asm-topology-panel')).toBeNull();
    expect(document.activeElement).toBe(view.getByTestId('asm-right-search'));

    // 4. < 760px top-toggle Esc: 1st Esc unlocks source, 2nd Esc closes composer & remounts topology, restoring focus to toggleBtn (never BODY!)
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    await waitFor(() => expect(toggleBtn.getAttribute('aria-expanded')).toBe('false'));
    await waitFor(() => expect(view.getByTestId('asm-topology-panel')).toBeTruthy());
    await waitFor(() => expect(document.activeElement).toBe(toggleBtn));
    expect(document.activeElement).not.toBe(document.body);
  });
});
