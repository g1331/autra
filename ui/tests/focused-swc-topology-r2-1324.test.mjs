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
  computeTopologyOrthogonalWires,
  resolveConnectorFocusTarget,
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
    trigger(contentWidthMap = null) {
      const entries = [];
      for (const target of this._targets) {
        if (contentWidthMap && contentWidthMap.has(target)) {
          const inlineSize = contentWidthMap.get(target);
          entries.push({
            target,
            contentBoxSize: [{ inlineSize, blockSize: 400 }],
            contentRect: { width: inlineSize, height: 400 },
          });
        }
      }
      this._cb(entries, this);
    }
  };
}

function setRect(el, rect) {
  const full = {
    x: rect.left,
    y: rect.top,
    left: rect.left,
    top: rect.top,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    width: rect.width,
    height: rect.height,
    toJSON: () => ({}),
  };
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => full,
  });
}

function setElementBoxMetrics(el, { contentWidth, padX = 0, height = 500 }) {
  const clientWidth = contentWidth + padX;
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: clientWidth });
  el.style.paddingLeft = `${padX / 2}px`;
  el.style.paddingRight = `${padX / 2}px`;
  setRect(el, { left: 0, top: 0, width: clientWidth, height });
}

function triggerResizeObservers(contentWidthMap = null) {
  act(() => {
    for (const ro of resizeObservers) ro.trigger(contentWidthMap);
    window.dispatchEvent(new Event('resize'));
  });
}

/**
 * Counts EVERY natively focusable DOM element inside `container` whose real DOM `el.tabIndex === 0`.
 * Never relies on string-matching `[tabindex="0"]`, which misses native `<button>` elements.
 */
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
    workspace: mockWorkspace({ name: 'TopoR2Ecu' }),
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

describe('PR #1366 R2 Regressions (P1-01 .. P1-06 & P2-01 .. P2-03)', () => {
  test('P1-01: same-shortName LeftDoor/RightDoor disambiguation spans candidates, search, edges, action bar & ConnectionPreviewDialog to exact submit payload', async () => {
    const CENTRAL = '/Body/CentralLock';
    const LEFT_DOOR = '/Body/LeftDoor/DoorCtrl';
    const RIGHT_DOOR = '/Body/RightDoor/DoorCtrl';
    const T_CENTRAL = '/Application/CentralLockType';
    const T_DOOR = '/Application/DoorControllerType';

    const projection = {
      revision: 'p1-01-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: CENTRAL, file: 'c.arxml', typePath: T_CENTRAL },
        { composition: COMP, path: LEFT_DOOR, file: 'c.arxml', typePath: T_DOOR },
        { composition: COMP, path: RIGHT_DOOR, file: 'c.arxml', typePath: T_DOOR },
      ],
      types: [
        {
          path: T_CENTRAL,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [CENTRAL],
        },
        {
          path: T_DOOR,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: true,
          instances: [LEFT_DOOR, RIGHT_DOOR],
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports: [
        {
          endpoint: { context: CENTRAL, port: `${T_CENTRAL}/P_LockCmd` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/CentralToLeft`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: LEFT_DOOR, port: `${T_DOOR}/R_LockCmd` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/CentralToLeft`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: RIGHT_DOOR, port: `${T_DOOR}/R_LockCmd` },
          composition: COMP,
          direction: 'R',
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
          from: { context: CENTRAL, port: `${T_CENTRAL}/P_LockCmd` },
          to: { context: LEFT_DOOR, port: `${T_DOOR}/R_LockCmd` },
        },
      ],
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    const loadCandidatesMock = vi.fn().mockResolvedValue([
      {
        endpoint: { context: LEFT_DOOR, port: `${T_DOOR}/R_LockCmd` },
        status: 'connected',
        objectPath: `${COMP}/CentralToLeft`,
        reason: null,
      },
      {
        endpoint: { context: RIGHT_DOOR, port: `${T_DOOR}/R_LockCmd` },
        status: 'connectable',
        objectPath: '',
        reason: null,
      },
    ]);
    const previewMock = vi.fn().mockResolvedValue({
      revision: 'p1-01-rev',
      path: `${COMP}/Asm_CentralLock_DoorCtrl_P_LockCmd`,
      files: [{ path: 'comp.arxml', before: '', after: '<CONNECTOR/>', status: 'modified' }],
      affected: [],
      removed: [],
      blockers: [],
      generationDiagnostics: [],
    });
    const applyMock = vi.fn().mockResolvedValue({
      result: { path: `${COMP}/Asm_CentralLock_DoorCtrl_P_LockCmd` },
    });

    const { view } = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', instancePath: CENTRAL },
      loadAssemblyCandidates: loadCandidatesMock,
      previewAssemblyChange: previewMock,
      applyAssemblyChange: applyMock,
    });

    // 1. Aggregated edge aria-label and expanded port-pair row disambiguate LeftDoor
    const leftEdgeBtn = view.getByTestId('topo-edge-outgoing-SR-assembly-DoorCtrl');
    expect(leftEdgeBtn.getAttribute('aria-label')).toContain('LeftDoor/DoorCtrl');
    fireEvent.click(leftEdgeBtn);
    expect(view.getByTestId('topo-expanded-panel').textContent).toContain('LeftDoor/DoorCtrl');
    expect(view.getByTestId('topo-pair-row-CentralToLeft').textContent).toContain(
      'LeftDoor/DoorCtrl.R_LockCmd',
    );

    // 2. Open candidate picker from CentralLock.P_LockCmd
    fireEvent.click(view.getByTestId('topo-connect-from-P_LockCmd'));
    await waitFor(() => expect(loadCandidatesMock).toHaveBeenCalledTimes(1));

    // Both DoorCtrl candidate rows show disambiguated parent prefixes
    const leftRow = view.container.querySelector(
      `[data-right-port-key="${LEFT_DOOR}::${T_DOOR}/R_LockCmd"]`,
    );
    const rightRow = view.container.querySelector(
      `[data-right-port-key="${RIGHT_DOOR}::${T_DOOR}/R_LockCmd"]`,
    );
    expect(leftRow.textContent).toContain('LeftDoor/DoorCtrl / R_LockCmd');
    expect(rightRow.textContent).toContain('RightDoor/DoorCtrl / R_LockCmd');

    // 3. Candidate search indexes full endpoint.context & disambiguation path
    const searchInput = view.getByTestId('asm-right-search');
    fireEvent.change(searchInput, { target: { value: 'RightDoor' } });
    expect(
      view.container.querySelector(`[data-right-port-key="${LEFT_DOOR}::${T_DOOR}/R_LockCmd"]`),
    ).toBeNull();
    const filteredRightRow = view.container.querySelector(
      `[data-right-port-key="${RIGHT_DOOR}::${T_DOOR}/R_LockCmd"]`,
    );
    expect(filteredRightRow).toBeTruthy();

    // 4. Select RightDoor candidate -> action bar disambiguates target
    fireEvent.click(filteredRightRow);
    const actionBar = view.getByTestId('asm-connect-action-bar');
    expect(actionBar.textContent).toContain('RightDoor/DoorCtrl.R_LockCmd');

    // 5. Open ConnectionPreviewDialog -> confirmation summary clearly displays disambiguated & full parent paths
    fireEvent.click(view.getByTestId('asm-preview-connect-btn'));
    await waitFor(() => expect(view.getByTestId('connection-preview-dialog')).toBeTruthy());
    expect(view.getByTestId('connection-preview-endpoints').textContent).toContain(
      'RightDoor/DoorCtrl.R_LockCmd',
    );
    expect(view.getByTestId('connection-preview-full-paths').textContent).toContain(RIGHT_DOOR);
    expect(view.getByTestId('connection-preview-full-paths').textContent).not.toContain(LEFT_DOOR);

    // 6. Confirm apply -> exact SwcConnectionEdit payload targets RIGHT_DOOR
    fireEvent.click(view.getByTestId('connection-preview-apply-btn'));
    await waitFor(() => expect(applyMock).toHaveBeenCalledTimes(1));
    const submittedReq = applyMock.mock.calls[0][0];
    expect(submittedReq.connect.query.from).toEqual({
      context: CENTRAL,
      port: `${T_CENTRAL}/P_LockCmd`,
    });
    expect(submittedReq.connect.to).toEqual({
      context: RIGHT_DOOR,
      port: `${T_DOOR}/R_LockCmd`,
    });
  });

  test('P1-02: Problems connectorPath-only jump (Assembly & Delegation) and All-Connections cross-center click sync deterministically', () => {
    const HUB = `${COMP}/Hub`;
    const PEER1 = `${COMP}/Peer_01`;
    const TWO_HOP = `${COMP}/TwoHopRemote`;
    const T_SWC = '/Application/SwcType';

    const projection = {
      revision: 'p1-02-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: HUB, file: 'c.arxml', typePath: T_SWC },
        { composition: COMP, path: PEER1, file: 'c.arxml', typePath: T_SWC },
        { composition: COMP, path: TWO_HOP, file: 'c.arxml', typePath: T_SWC },
      ],
      types: [
        {
          path: T_SWC,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: true,
          instances: [HUB, PEER1, TWO_HOP],
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports: [
        {
          endpoint: { context: HUB, port: `${T_SWC}/P_HubA` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/HubToPeer1A`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: HUB, port: `${T_SWC}/P_HubB` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/HubToPeer1B`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: HUB, port: `${T_SWC}/P_HubC` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/HubToPeer1C`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: PEER1, port: `${T_SWC}/R_InA` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/HubToPeer1A`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: PEER1, port: `${T_SWC}/R_InB` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/HubToPeer1B`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: PEER1, port: `${T_SWC}/R_InC` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/HubToPeer1C`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: PEER1, port: `${T_SWC}/P_Relay` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/Peer1ToTwoHop`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: TWO_HOP, port: `${T_SWC}/R_Remote` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/Peer1ToTwoHop`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: COMP, port: `${COMP}/P_ExtOut` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/Del_TwoHopOut`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: TWO_HOP, port: `${T_SWC}/P_DelOut` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/Del_TwoHopOut`],
          readOnlyReason: null,
        },
      ],
      connectors: [
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/HubToPeer1A`,
          composition: COMP,
          delegation: false,
          from: { context: HUB, port: `${T_SWC}/P_HubA` },
          to: { context: PEER1, port: `${T_SWC}/R_InA` },
        },
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/HubToPeer1B`,
          composition: COMP,
          delegation: false,
          from: { context: HUB, port: `${T_SWC}/P_HubB` },
          to: { context: PEER1, port: `${T_SWC}/R_InB` },
        },
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/HubToPeer1C`,
          composition: COMP,
          delegation: false,
          from: { context: HUB, port: `${T_SWC}/P_HubC` },
          to: { context: PEER1, port: `${T_SWC}/R_InC` },
        },
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/Peer1ToTwoHop`,
          composition: COMP,
          delegation: false,
          from: { context: PEER1, port: `${T_SWC}/P_Relay` },
          to: { context: TWO_HOP, port: `${T_SWC}/R_Remote` },
        },
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/Del_TwoHopOut`,
          composition: COMP,
          delegation: true,
          from: { context: COMP, port: `${COMP}/P_ExtOut` },
          to: { context: TWO_HOP, port: `${T_SWC}/P_DelOut` },
        },
      ],
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    // 1. Problems passes ONLY connectorPath for Peer1ToTwoHop (Hub has 3 connections, Peer1ToTwoHop does not touch Hub)
    const { view } = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', connectorPath: `${COMP}/Peer1ToTwoHop` },
    });

    // Must resolve center to Peer_01 (NOT Hub!), auto-expand Peer_01 -> TwoHopRemote, and highlight Peer1ToTwoHop
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(PEER1);
    const highlightedPair = view.getByTestId('topo-pair-row-Peer1ToTwoHop');
    expect(highlightedPair.className).toContain('is-highlighted');
    const highlightedListRow = view.container.querySelector(
      `[data-connector-row="${COMP}/Peer1ToTwoHop"]`,
    );
    expect(highlightedListRow.className).toContain('is-highlighted');
    expect(scrollSpy).toHaveBeenCalled();

    // 2. Problems passes ONLY connectorPath for Delegation connector Del_TwoHopOut
    cleanup();
    const delView = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', connectorPath: `${COMP}/Del_TwoHopOut` },
    }).view;
    expect(delView.getByTestId('asm-mode-delegation').getAttribute('aria-selected')).toBe('true');
    expect(delView.getByTestId('topo-focus-node').textContent).toContain('P_ExtOut');
    expect(delView.getByTestId('topo-pair-row-Del_TwoHopOut').className).toContain(
      'is-highlighted',
    );

    // 3. Starting on Hub with Hub->Peer_01 expanded, switch to "All connections" and click Peer1ToTwoHop
    cleanup();
    const listSyncView = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', instancePath: HUB },
    }).view;
    expect(listSyncView.getByTestId('topo-focus-node').dataset.focusContext).toBe(HUB);
    fireEvent.click(listSyncView.getByTestId('topo-edge-outgoing-SR-assembly-Peer_01'));
    expect(listSyncView.getByTestId('topo-pair-row-HubToPeer1A')).toBeTruthy();

    fireEvent.click(listSyncView.getByTestId('asm-scope-all'));
    fireEvent.click(listSyncView.getByTestId('asm-route-select-Peer1ToTwoHop'));

    // Topology center MUST switch from Hub -> Peer_01, clearing old Hub expanded group and expanding Peer1ToTwoHop
    expect(listSyncView.getByTestId('topo-focus-node').dataset.focusContext).toBe(PEER1);
    expect(listSyncView.queryByTestId('topo-pair-row-HubToPeer1A')).toBeNull();
    expect(listSyncView.getByTestId('topo-pair-row-Peer1ToTwoHop').className).toContain(
      'is-highlighted',
    );

    // Pure helper sanity check
    const resolved = resolveConnectorFocusTarget(projection.connectors[3], {
      instances: projection.instances,
      preferredInstancePath: HUB,
      preferredDelegationMode: false,
    });
    expect(resolved.focusInstancePath).toBe(PEER1);
    expect(resolved.delegationMode).toBe(false);
  });

  test('P1-03: strict single el.tabIndex===0 per region, keyboard-only reachability of Focus/Connect/Disconnect, and <760px focus restore', async () => {
    const CENTER = `${COMP}/Center`;
    const PEER = `${COMP}/PeerA`;
    const T_C = '/Application/CenterType';
    const T_P = '/Application/PeerType';

    const projection = {
      revision: 'p1-03-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: CENTER, file: 'c.arxml', typePath: T_C },
        { composition: COMP, path: PEER, file: 'c.arxml', typePath: T_P },
      ],
      types: [
        {
          path: T_C,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [CENTER],
        },
        {
          path: T_P,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [PEER],
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports: [
        {
          endpoint: { context: CENTER, port: `${T_C}/P_Connected` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/Link_CenterToPeer`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_C}/P_Free` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: PEER, port: `${T_P}/R_In` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/Link_CenterToPeer`],
          readOnlyReason: null,
        },
      ],
      connectors: [
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/Link_CenterToPeer`,
          composition: COMP,
          delegation: false,
          from: { context: CENTER, port: `${T_C}/P_Connected` },
          to: { context: PEER, port: `${T_P}/R_In` },
        },
      ],
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    const loadCandidatesMock = vi.fn().mockResolvedValue([
      {
        endpoint: { context: PEER, port: `${T_P}/R_In` },
        status: 'connectable',
        objectPath: '',
        reason: null,
      },
    ]);
    const previewRemoveMock = vi.fn().mockResolvedValue({
      revision: 'p1-03-rev',
      path: `${COMP}/Link_CenterToPeer`,
      files: [],
      affected: [],
      removed: [`${COMP}/Link_CenterToPeer`],
      blockers: [],
      generationDiagnostics: [],
    });

    const { view } = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', instancePath: CENTER },
      loadAssemblyCandidates: loadCandidatesMock,
      previewAssemblyChange: previewRemoveMock,
    });

    // 1. Strict single el.tabIndex === 0 in EVERY region (even with topo-view-unconnected-btn visible)
    expect(getTabbableElements(view.getByTestId('asm-rail-list'))).toHaveLength(1);
    expect(getTabbableElements(view.getByTestId('topo-graph-region'))).toHaveLength(1);
    expect(getTabbableElements(view.getByTestId('asm-connectors-list'))).toHaveLength(1);

    // 2. Pure keyboard navigation inside topology: Focus -> ArrowRight -> Edge -> Enter (expand)
    const focusNode = view.getByTestId('topo-focus-node');
    focusNode.focus();
    fireEvent.keyDown(focusNode, { key: 'ArrowRight' });
    const edgeBtn = view.getByTestId('topo-edge-outgoing-SR-assembly-PeerA');
    expect(document.activeElement).toBe(edgeBtn);
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });

    // Strict single el.tabIndex === 0 inside expanded list too
    const expandedList = view.getByTestId('topo-expanded-list');
    expect(getTabbableElements(expandedList)).toHaveLength(1);

    // 3. Pure keyboard navigation inside expanded port-pair row: Trigger -> ArrowRight -> "Connect from this port" -> ArrowRight -> "Disconnect"
    const pairTrigger = view
      .getByTestId('topo-pair-row-Link_CenterToPeer')
      .querySelector('[data-topo-expanded-item="true"]');
    pairTrigger.focus();
    fireEvent.keyDown(pairTrigger, { key: 'ArrowRight' });
    const connectBtn = view.getByTestId('topo-connect-from-P_Connected');
    expect(document.activeElement).toBe(connectBtn);
    expect(getTabbableElements(expandedList)).toHaveLength(1);

    fireEvent.keyDown(connectBtn, { key: 'ArrowRight' });
    const disconnectBtn = view.getByTestId('topo-disconnect-Link_CenterToPeer');
    expect(document.activeElement).toBe(disconnectBtn);
    expect(getTabbableElements(expandedList)).toHaveLength(1);

    // Pressing Enter on Disconnect opens AssemblyRemoveDialog purely via keyboard
    fireEvent.keyDown(disconnectBtn, { key: 'Enter' });
    await waitFor(() => expect(view.getByTestId('assembly-remove-dialog')).toBeTruthy());
    fireEvent.keyDown(view.getByTestId('assembly-remove-dialog'), { key: 'Escape' });
    // Close dialog via Cancel button
    const cancelBtns = view.container.querySelectorAll('[role="dialog"] button');
    if (cancelBtns.length > 0) fireEvent.click(cancelBtns[0]);

    // 4. Pure keyboard reachability of "Focus instance" (以此为中心) on peer node
    edgeBtn.focus();
    fireEvent.keyDown(edgeBtn, { key: 'ArrowRight' });
    const peerBtn = view.getByTestId('topo-peer-outgoing-PeerA');
    expect(document.activeElement).toBe(peerBtn);
    fireEvent.keyDown(peerBtn, { key: 'ArrowRight' });
    const focusPeerBtn = view.getByTestId('topo-focus-peer-outgoing-PeerA');
    expect(document.activeElement).toBe(focusPeerBtn);
    expect(getTabbableElements(view.getByTestId('topo-graph-region'))).toHaveLength(1);
    fireEvent.keyDown(focusPeerBtn, { key: 'Enter' });
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(PEER);

    // Return back to Center for < 760px focus-restore test
    fireEvent.click(view.getByTestId('topo-focus-back-btn'));
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(CENTER);

    // 5. < 760px narrow panel: launching candidate picker unmounts topology, MUST focus candidate search (never BODY),
    //    and Esc remounts topology and restores focus by stable endpointKey!
    const panel = view.getByTestId('port-assembly-panel');
    setElementBoxMetrics(panel, { contentWidth: 720, padX: 0 });
    triggerResizeObservers(new Map([[panel, 720]]));

    const viewUnconnBtn = view.getByTestId('topo-view-unconnected-btn');
    viewUnconnBtn.focus();
    fireEvent.keyDown(viewUnconnBtn, { key: 'Enter' });

    const freeRowTrigger = view
      .getByTestId('topo-port-row-P_Free')
      .querySelector('[data-topo-expanded-item="true"]');
    freeRowTrigger.focus();
    fireEvent.keyDown(freeRowTrigger, { key: 'ArrowRight' });
    const connectFreeBtn = view.getByTestId('topo-connect-from-P_Free');
    expect(document.activeElement).toBe(connectFreeBtn);
    fireEvent.keyDown(connectFreeBtn, { key: 'Enter' });

    // Topology unmounts in < 760px narrow layout while composer is open
    expect(view.queryByTestId('asm-topology-panel')).toBeNull();
    // Focus MUST NOT fall back to BODY — it must land inside the candidate picker search input
    expect(document.activeElement).toBe(view.getByTestId('asm-right-search'));
    expect(document.activeElement).not.toBe(document.body);

    // Press Esc directly on activeElement -> closes candidate picker, remounts topology, restores focus to freshly mounted P_Free connect button!
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    await waitFor(() => expect(view.getByTestId('asm-topology-panel')).toBeTruthy());
    await waitFor(() =>
      expect(document.activeElement).toBe(view.getByTestId('topo-connect-from-P_Free')),
    );

    // 6. Read-only mode: even with disabled buttons wrapped in DisabledTooltip, strict single tabIndex === 0 holds!
    cleanup();
    const roView = renderAssembly(
      { ...projection, readOnlyReason: '只读工程' },
      { schedFocus: { tab: 'assembly', instancePath: CENTER } },
    ).view;
    expect(getTabbableElements(roView.getByTestId('asm-rail-list'))).toHaveLength(1);
    expect(getTabbableElements(roView.getByTestId('topo-graph-region'))).toHaveLength(1);
    expect(getTabbableElements(roView.getByTestId('asm-connectors-list'))).toHaveLength(1);
  });

  test('P1-04 & P2-03: shared SVG orthogonal wires anchor within <=4px of node borders and align content-box 519/520/521px across horizontal/vertical orientations', () => {
    const IN_PEER = `${COMP}/SensorIn`;
    const CENTER = `${COMP}/Controller`;
    const OUT_PEER = `${COMP}/ActuatorOut`;
    const T = '/Application/SwcType';

    // 1. Pure orthogonal wire calculator verifies exact border attachment & vertical orientation arrows
    const focusRect = { left: 260, top: 80, right: 460, bottom: 150, width: 200, height: 70 };
    const inPeerRect = { left: 10, top: 85, right: 170, bottom: 145, width: 160, height: 60 };
    const outPeerRect = { left: 550, top: 85, right: 710, bottom: 145, width: 160, height: 60 };
    const horizWires = computeTopologyOrthogonalWires({
      stageWidth: 720,
      stageHeight: 240,
      orientation: 'horizontal',
      focusContextPath: CENTER,
      focusRect,
      edges: [
        {
          edgeId: 'e-in',
          flowSide: 'incoming',
          semanticArrow: 'peer-to-focus',
          category: 'assembly',
          selected: false,
          dimmed: false,
          peerContextPath: IN_PEER,
          peerRect: inPeerRect,
          edgeRect: { left: 185, top: 104, right: 245, bottom: 126, width: 60, height: 22 },
        },
        {
          edgeId: 'e-out',
          flowSide: 'outgoing',
          semanticArrow: 'focus-to-peer',
          category: 'assembly',
          selected: true,
          dimmed: false,
          peerContextPath: OUT_PEER,
          peerRect: outPeerRect,
          edgeRect: { left: 475, top: 104, right: 535, bottom: 126, width: 60, height: 22 },
        },
        {
          edgeId: 'e-unres',
          flowSide: 'unresolved',
          semanticArrow: 'unresolved',
          category: 'assembly',
          selected: false,
          dimmed: false,
          peerContextPath: '__unresolved__',
          peerRect: null,
          edgeRect: { left: 310, top: 180, right: 410, bottom: 204, width: 100, height: 24 },
        },
      ],
    });

    const wIn = horizWires.find((w) => w.edgeId === 'e-in');
    const wOut = horizWires.find((w) => w.edgeId === 'e-out');
    const wUnres = horizWires.find((w) => w.edgeId === 'e-unres');
    expect(Math.abs(wIn.x1 - inPeerRect.right)).toBeLessThanOrEqual(4);
    expect(Math.abs(wIn.x2 - focusRect.left)).toBeLessThanOrEqual(4);
    expect(wIn.arrowDirection).toBe('right');
    expect(Math.abs(wOut.x1 - focusRect.right)).toBeLessThanOrEqual(4);
    expect(Math.abs(wOut.x2 - outPeerRect.left)).toBeLessThanOrEqual(4);
    expect(wOut.arrowDirection).toBe('right');
    expect(wUnres.arrowDirection).toBe('none');
    expect(wUnres.arrowD).toBeNull();

    // Vertical orientation (< 520px): incoming peer above focus -> downward arrow; focus above outgoing peer -> downward arrow
    const vFocusRect = { left: 10, top: 120, right: 410, bottom: 188, width: 400, height: 68 };
    const vInRect = { left: 10, top: 20, right: 320, bottom: 72, width: 310, height: 52 };
    const vOutRect = { left: 10, top: 230, right: 320, bottom: 282, width: 310, height: 52 };
    const vertWires = computeTopologyOrthogonalWires({
      stageWidth: 420,
      stageHeight: 310,
      orientation: 'vertical',
      focusContextPath: CENTER,
      focusRect: vFocusRect,
      edges: [
        {
          edgeId: 'e-in',
          flowSide: 'incoming',
          semanticArrow: 'peer-to-focus',
          category: 'assembly',
          selected: false,
          dimmed: false,
          peerContextPath: IN_PEER,
          peerRect: vInRect,
          edgeRect: { left: 332, top: 34, right: 404, bottom: 58, width: 72, height: 24 },
        },
        {
          edgeId: 'e-out',
          flowSide: 'outgoing',
          semanticArrow: 'focus-to-peer',
          category: 'assembly',
          selected: false,
          dimmed: false,
          peerContextPath: OUT_PEER,
          peerRect: vOutRect,
          edgeRect: { left: 332, top: 244, right: 404, bottom: 268, width: 72, height: 24 },
        },
      ],
    });
    const vwIn = vertWires.find((w) => w.edgeId === 'e-in');
    const vwOut = vertWires.find((w) => w.edgeId === 'e-out');
    expect(Math.abs(vwIn.y1 - vInRect.bottom)).toBeLessThanOrEqual(4);
    expect(Math.abs(vwIn.y2 - vFocusRect.top)).toBeLessThanOrEqual(4);
    expect(vwIn.arrowDirection).toBe('down');
    expect(Math.abs(vwOut.y1 - vFocusRect.bottom)).toBeLessThanOrEqual(4);
    expect(Math.abs(vwOut.y2 - vOutRect.top)).toBeLessThanOrEqual(4);
    expect(vwOut.arrowDirection).toBe('down');

    // 2. Rendered component test for 519 / 520 / 521 px content-box (with 24px horizontal padding!) + 0x0 hidden-state guard
    const projection = {
      revision: 'p2-03-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: IN_PEER, file: 'c.arxml', typePath: T },
        { composition: COMP, path: CENTER, file: 'c.arxml', typePath: T },
        { composition: COMP, path: OUT_PEER, file: 'c.arxml', typePath: T },
      ],
      types: [
        {
          path: T,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: true,
          instances: [IN_PEER, CENTER, OUT_PEER],
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports: [
        {
          endpoint: { context: IN_PEER, port: `${T}/P_In` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/InToCtrl`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T}/R_In` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/InToCtrl`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T}/P_Out` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/CtrlToOut`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: OUT_PEER, port: `${T}/R_Out` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/CtrlToOut`],
          readOnlyReason: null,
        },
      ],
      connectors: [
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/InToCtrl`,
          composition: COMP,
          delegation: false,
          from: { context: IN_PEER, port: `${T}/P_In` },
          to: { context: CENTER, port: `${T}/R_In` },
        },
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/CtrlToOut`,
          composition: COMP,
          delegation: false,
          from: { context: CENTER, port: `${T}/P_Out` },
          to: { context: OUT_PEER, port: `${T}/R_Out` },
        },
      ],
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    const { view } = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', instancePath: CENTER },
    });

    const canvas = view.getByTestId('topo-blank-dropzone');
    const stage = canvas.querySelector('.asm-topo-stage');
    const focusEl = view.getByTestId('topo-focus-node');
    const inCardEl = view.container.querySelector(`[data-peer-card-context="${IN_PEER}"]`);
    const outCardEl = view.container.querySelector(`[data-peer-card-context="${OUT_PEER}"]`);

    // 519px content width (border-box 543px with 24px padding) -> MUST be vertical!
    setElementBoxMetrics(canvas, { contentWidth: 519, padX: 24 });
    setRect(stage, { left: 0, top: 0, width: 519, height: 320 });
    setRect(inCardEl, { left: 0, top: 20, width: 420, height: 50 });
    setRect(focusEl, { left: 0, top: 120, width: 519, height: 68 });
    setRect(outCardEl, { left: 0, top: 240, width: 420, height: 50 });
    triggerResizeObservers(new Map([[canvas, 519]]));

    expect(view.getByTestId('asm-topology-panel').dataset.topologyOrientation).toBe('vertical');
    const vWireNodes = view.getByTestId('topo-wires-svg').querySelectorAll('[data-wire-edge-id]');
    expect(vWireNodes.length).toBe(2);
    expect(vWireNodes[0].dataset.wireOrientation).toBe('vertical');
    expect(vWireNodes[0].dataset.wireDirection).toBe('down');

    // Keyboard navigation at 519px uses vertical linear flow (ArrowDown moves from incoming peer -> focus-peer btn)
    const inPeerBtn = view.getByTestId('topo-peer-incoming-SensorIn');
    inPeerBtn.focus();
    fireEvent.keyDown(inPeerBtn, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(view.getByTestId('topo-focus-peer-incoming-SensorIn'));

    // Hidden state 0x0 guard: zero rect MUST NOT wipe previously computed SVG wires
    setRect(stage, { left: 0, top: 0, width: 0, height: 0 });
    triggerResizeObservers();
    expect(view.getByTestId('topo-wires-svg').querySelectorAll('[data-wire-edge-id]').length).toBe(
      2,
    );

    // 520px content width (border-box 544px with 24px padding) -> switches cleanly to horizontal!
    setElementBoxMetrics(canvas, { contentWidth: 520, padX: 24 });
    setRect(stage, { left: 0, top: 0, width: 520, height: 180 });
    setRect(inCardEl, { left: 0, top: 50, width: 120, height: 50 });
    setRect(focusEl, { left: 180, top: 40, width: 160, height: 70 });
    setRect(outCardEl, { left: 400, top: 50, width: 120, height: 50 });
    triggerResizeObservers(new Map([[canvas, 520]]));
    expect(view.getByTestId('asm-topology-panel').dataset.topologyOrientation).toBe('horizontal');
    const hWireNodes = view.getByTestId('topo-wires-svg').querySelectorAll('[data-wire-edge-id]');
    expect(hWireNodes[0].dataset.wireOrientation).toBe('horizontal');
    expect(hWireNodes[0].dataset.wireDirection).toBe('right');

    // 521px content width -> stays horizontal
    setElementBoxMetrics(canvas, { contentWidth: 521, padX: 24 });
    triggerResizeObservers(new Map([[canvas, 521]]));
    expect(view.getByTestId('asm-topology-panel').dataset.topologyOrientation).toBe('horizontal');
  });

  test('P1-05: port search matches strictly by full endpointKey and unconnected group never falls back to allPorts', () => {
    const CENTER = `${COMP}/Center`;
    const PEER = `${COMP}/Peer`;
    const T_C = '/Application/CenterType';
    const T_P = '/Application/PeerType';

    const projection = {
      revision: 'p1-05-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [
        { composition: COMP, path: CENTER, file: 'c.arxml', typePath: T_C },
        { composition: COMP, path: PEER, file: 'c.arxml', typePath: T_P },
      ],
      types: [
        {
          path: T_C,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [CENTER],
        },
        {
          path: T_P,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [PEER],
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports: [
        // Center's OWN R_LockCmd is UNCONNECTED, while Peer has a CONNECTED R_LockCmd connected to Center's P_LockCmd!
        {
          endpoint: { context: CENTER, port: `${T_C}/P_LockCmd` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/CenterToPeerLock`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_C}/R_LockCmd` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: PEER, port: `${T_P}/R_LockCmd` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/CenterToPeerLock`],
          readOnlyReason: null,
        },
      ],
      connectors: [
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/CenterToPeerLock`,
          composition: COMP,
          delegation: false,
          from: { context: CENTER, port: `${T_C}/P_LockCmd` },
          to: { context: PEER, port: `${T_P}/R_LockCmd` },
        },
      ],
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    const { view } = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', instancePath: CENTER },
    });

    // 1. Search "R_LockCmd" on Center -> click hit chip for Center's unconnected R_LockCmd
    fireEvent.change(view.getByTestId('topo-search-input'), { target: { value: 'R_LockCmd' } });
    fireEvent.click(view.getByTestId('topo-port-hit-R_LockCmd'));

    // MUST open unconnected ports showing Center::R_LockCmd, NEVER falsely expand Center->Peer edge!
    expect(view.queryByTestId('topo-pair-row-CenterToPeerLock')).toBeNull();
    expect(view.getByTestId('topo-port-row-R_LockCmd').dataset.portKey).toBe(
      `${CENTER}::${T_C}/R_LockCmd`,
    );

    // 2. Focus Peer (where ALL ports are connected, unconnectedPorts.length === 0) with active search
    fireEvent.click(view.getByTestId('topo-focus-peer-outgoing-Peer'));
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(PEER);
    fireEvent.change(view.getByTestId('topo-search-input'), { target: { value: 'R_LockCmd' } });
    fireEvent.click(view.getByTestId('topo-focus-node'));

    // MUST render empty zero-unconnected state and NEVER disguise Peer's connected R_LockCmd as unconnected!
    expect(view.getByTestId('topo-no-unconnected-empty')).toBeTruthy();
    expect(view.container.querySelectorAll('[data-port-key]')).toHaveLength(0);
  });

  test('P1-06: per-port SwcPort.readOnlyReason gates source drag, blank drop, target drop, and keyboard Connect from this port', () => {
    const SRC = `${COMP}/Producer`;
    const DST = `${COMP}/Consumer`;
    const T_SRC = '/Application/ProducerType';
    const T_DST = '/Application/ConsumerType';
    const SRC_RO_REASON = '源端口由外部只读 ARXML 锁定';
    const DST_RO_REASON = '目标端口来自锁定类型定义';

    const projection = {
      revision: 'p1-06-rev',
      readOnlyReason: null, // Project itself IS writable!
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
          endpoint: { context: SRC, port: `${T_SRC}/P_Locked` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: SRC_RO_REASON,
        },
        {
          endpoint: { context: SRC, port: `${T_SRC}/P_Writable` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: null,
        },
        {
          endpoint: { context: SRC, port: `${T_SRC}/R_LockedTarget` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [],
          readOnlyReason: DST_RO_REASON,
        },
        {
          endpoint: { context: DST, port: `${T_DST}/R_ConsumerIn` },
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

    const loadCandidatesMock = vi.fn().mockResolvedValue([]);
    const previewMock = vi.fn();

    const { view } = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', instancePath: SRC },
      loadAssemblyCandidates: loadCandidatesMock,
      previewAssemblyChange: previewMock,
    });

    fireEvent.click(view.getByTestId('topo-view-unconnected-btn'));

    // 1. Read-only source port P_Locked: draggable=false, connect button disabled with exact reason, inline note visible
    const lockedRow = view.getByTestId('topo-port-row-P_Locked');
    expect(lockedRow.draggable).toBe(false);
    expect(view.getByTestId('topo-port-readonly-P_Locked').textContent).toContain(SRC_RO_REASON);
    const lockedConnectBtn = view.getByTestId('topo-connect-from-P_Locked');
    expect(lockedConnectBtn.disabled).toBe(true);
    expect(lockedConnectBtn.closest('.disabled-tooltip-wrap')?.dataset.disabledReason).toContain(
      SRC_RO_REASON,
    );

    // Attempt dragStart, blank drop, and keyboard Enter on P_Locked -> MUST NOT open composer or query candidates!
    fireEvent.dragStart(lockedRow, {
      dataTransfer: { setData: () => {}, getData: () => `${SRC}::${T_SRC}/P_Locked` },
    });
    expect(view.queryByTestId('topo-drag-active')).toBeNull();
    fireEvent.drop(view.getByTestId('topo-blank-dropzone'), {
      dataTransfer: { getData: () => `${SRC}::${T_SRC}/P_Locked` },
    });
    const lockedTrigger = lockedRow.querySelector('[data-topo-expanded-item="true"]');
    fireEvent.keyDown(lockedTrigger, { key: 'Enter' });
    expect(loadCandidatesMock).not.toHaveBeenCalled();
    expect(view.getByTestId('topo-readonly-rejection').textContent).toContain(SRC_RO_REASON);

    // 2. Writable source port P_Writable dropped onto read-only target port R_LockedTarget -> rejected in-place with target readOnlyReason
    const writableRow = view.getByTestId('topo-port-row-P_Writable');
    expect(writableRow.draggable).toBe(true);
    fireEvent.dragStart(writableRow, {
      dataTransfer: { setData: () => {}, getData: () => `${SRC}::${T_SRC}/P_Writable` },
    });
    expect(view.getByTestId('topo-drag-active')).toBeTruthy();

    fireEvent.drop(view.getByTestId('topo-port-row-R_LockedTarget'), {
      dataTransfer: { getData: () => `${SRC}::${T_SRC}/P_Writable` },
    });
    expect(previewMock).not.toHaveBeenCalled();
    expect(view.getByTestId('topo-readonly-rejection').textContent).toContain(DST_RO_REASON);
  });

  test('P2-01 & P2-02: unresolved list renders no-arrow unknown state (zh/en) and Delegation focus-instance switches to Assembly & Back restores exact boundary port', () => {
    const CENTER = `${COMP}/Center`;
    const T_C = '/Application/CenterType';

    const projection = {
      revision: 'p2-01-02-rev',
      readOnlyReason: null,
      compositions: [COMP],
      instances: [{ composition: COMP, path: CENTER, file: 'c.arxml', typePath: T_C }],
      types: [
        {
          path: T_C,
          file: 't.arxml',
          kind: 'APPLICATION-SW-COMPONENT-TYPE',
          supportsMultipleInstantiation: false,
          instances: [CENTER],
        },
      ],
      interfaces: makeBaseInterfaces(),
      ports: [
        {
          endpoint: { context: COMP, port: `${COMP}/P_ExtA` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/Del_A`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: COMP, port: `${COMP}/R_ExtB` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/Del_B`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_C}/P_InnerA` },
          composition: COMP,
          direction: 'P',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/Del_A`, `${COMP}/BrokenLink`],
          readOnlyReason: null,
        },
        {
          endpoint: { context: CENTER, port: `${T_C}/R_InnerB` },
          composition: COMP,
          direction: 'R',
          interface: IF_SR,
          specs: [],
          connections: [`${COMP}/Del_B`],
          readOnlyReason: null,
        },
      ],
      connectors: [
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/Del_A`,
          composition: COMP,
          delegation: true,
          from: { context: COMP, port: `${COMP}/P_ExtA` },
          to: { context: CENTER, port: `${T_C}/P_InnerA` },
        },
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/Del_B`,
          composition: COMP,
          delegation: true,
          from: { context: COMP, port: `${COMP}/R_ExtB` },
          to: { context: CENTER, port: `${T_C}/R_InnerB` },
        },
        {
          interface: IF_SR,
          interfaceKind: 'SENDER-RECEIVER-INTERFACE',
          path: `${COMP}/BrokenLink`,
          composition: COMP,
          delegation: false,
          from: { context: CENTER, port: `${T_C}/P_InnerA` },
          to: { context: `${COMP}/MissingInst`, port: '/Missing/R_Ghost' },
        },
      ],
      tasks: [],
      events: [],
      timingSources: [],
      generationDiagnostics: [],
    };

    // 1. P2-01 in English locale: unresolved connection list row renders no directional arrow & "Unresolved endpoint"
    previewLanguage('en');
    const { view } = renderAssembly(projection, {
      schedFocus: { tab: 'assembly', instancePath: CENTER },
    });
    const brokenRow = view.container.querySelector(`[data-connector-row="${COMP}/BrokenLink"]`);
    expect(brokenRow).toBeTruthy();
    expect(brokenRow.getAttribute('data-connector-resolved')).toBe('false');
    expect(brokenRow.querySelector('[data-route-arrow="none"]')).toBeTruthy();
    expect(brokenRow.querySelector('.asm-route-wire-line.is-unresolved')).toBeTruthy();
    expect(brokenRow.textContent).toContain('Unresolved endpoint');

    // 2. P2-02: Switch to Delegation mode -> pick SECOND boundary port R_ExtB -> Focus internal instance Center
    fireEvent.click(view.getByTestId('asm-mode-delegation'));
    fireEvent.click(view.getByTestId('asm-left-port-TopComp-R_ExtB'));
    expect(view.getByTestId('topo-focus-node').textContent).toContain('R_ExtB');

    // Click "Focus instance" on internal peer Center
    const focusCenterBtn = view.getByTestId('topo-focus-peer-outgoing-Center');
    fireEvent.click(focusCenterBtn);

    // Must synchronize delegationMode -> false (Assembly tab active) and genuinely center on Center!
    expect(view.getByTestId('asm-mode-assembly').getAttribute('aria-selected')).toBe('true');
    expect(view.getByTestId('topo-focus-node').dataset.focusContext).toBe(CENTER);
    expect(view.getByTestId('topo-focus-back-btn').textContent).toContain('R_ExtB');

    // Click Back -> restores delegationMode === true AND exact original boundary port R_ExtB (NOT P_ExtA!)
    fireEvent.click(view.getByTestId('topo-focus-back-btn'));
    expect(view.getByTestId('asm-mode-delegation').getAttribute('aria-selected')).toBe('true');
    expect(view.getByTestId('topo-focus-node').textContent).toContain('R_ExtB');
  });
});
