// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { previewLanguage, useLocale } from '../src/i18n';
import {
  buildCommunicationModel,
  parseDbcFrameMetadataFromArxml,
  parseDbcSignalMetadataFromArxml,
} from '../src/features/views/model';
import { CommunicationView } from '../src/features/views/CommunicationView';
import { DbcDeltaDialog } from '../src/features/project/DbcDeltaDialog';
import { SourceEntry } from '../src/features/project/SourceEntry';
import { mockController, mockProjection, mockWorkspace } from './support/workbench-state.mjs';
import { withCommands } from './support/commands.mjs';

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: native.invoke }));

globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};

// Radix Select uses pointer capture / scrollIntoView in jsdom.
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.releasePointerCapture ??= () => {};

afterEach(() => {
  cleanup();
  native.invoke.mockReset();
  previewLanguage('system');
});

const SAMPLE_EXTRACT_XML = `<?xml version='1.0' encoding='utf-8'?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <ELEMENTS>
        <CAN-FRAME>
          <SHORT-NAME>MotorStatusFrame</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="sourceId">dbc:frame:CAN0:std:0x100</SD>
                <SD GID="messageName">MotorStatus</SD>
                <SD GID="comment">电机实时状态与热保护监控报文</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </CAN-FRAME>
        <I-SIGNAL>
          <SHORT-NAME>WorkModeSignal</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="signalName">WorkMode</SD>
                <SD GID="comment">电机工作模式状态字</SD>
                <SD GID="valueTable">[{"value":0,"description":"关闭"},{"value":1,"description":"开启"},{"value":2,"description":"故障"}]</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </I-SIGNAL>
        <I-SIGNAL>
          <SHORT-NAME>StatorTempSignal</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="signalName">StatorTemp</SD>
                <SD GID="factor">1</SD>
                <SD GID="offset">-40</SD>
                <SD GID="unit">°C</SD>
                <SD GID="comment">定子绕组温度采样值</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </I-SIGNAL>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>`;

describe('ARXML DbcSource metadata extraction (CM_ BO_, CM_ SG_, VAL_)', () => {
  test('extracts frame comments, signal comments, and VAL_ tables even without scaling fields', () => {
    const frames = parseDbcFrameMetadataFromArxml(SAMPLE_EXTRACT_XML);
    const signals = parseDbcSignalMetadataFromArxml(SAMPLE_EXTRACT_XML);

    expect(frames.get('/Extract/MotorStatusFrame')?.comment).toBe('电机实时状态与热保护监控报文');
    expect(frames.get('MotorStatus')?.comment).toBe('电机实时状态与热保护监控报文');

    const workMode = signals.get('WorkMode');
    expect(workMode?.comment).toBe('电机工作模式状态字');
    expect(workMode?.valueDescriptions).toEqual([
      { value: 0, description: '关闭' },
      { value: 1, description: '开启' },
      { value: 2, description: '故障' },
    ]);

    const temp = signals.get('StatorTemp');
    expect(temp?.unit).toBe('°C');
    expect(temp?.comment).toBe('定子绕组温度采样值');
  });

  test('threads frame comments, signal comments, and VAL_ into buildCommunicationModel', () => {
    const projection = mockProjection({
      objects: [
        {
          objectId: 'canif-rx',
          parentId: null,
          sourceId: 's-ecuc',
          path: '/Config/CanIf/MotorStatusRx',
          shortName: 'MotorStatusRx',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCfg',
          writable: true,
          reason: null,
        },
        {
          objectId: 'pdu-1',
          parentId: null,
          sourceId: 's-ecuc',
          path: '/Config/EcuC/MotorStatusPdu',
          shortName: 'MotorStatusPdu',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/EcuC/Pdu',
          writable: true,
          reason: null,
        },
        {
          objectId: 'com-pdu',
          parentId: null,
          sourceId: 's-ecuc',
          path: '/Config/Com/MotorStatus',
          shortName: 'MotorStatus',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComIPdu',
          writable: true,
          reason: null,
        },
        {
          objectId: 'sig-mode',
          parentId: null,
          sourceId: 's-ecuc',
          path: '/Config/Com/WorkMode',
          shortName: 'WorkMode',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComSignal',
          writable: true,
          reason: null,
        },
      ],
      fields: [
        {
          fieldId: 'f-rx-pdu',
          objectId: 'canif-rx',
          definitionId: 'CanIfRxPduRef',
          elementKind: 'ECUC-REFERENCE-VALUE',
          kind: 'reference',
          lowerMultiplicity: 1,
          upperMultiplicity: 1,
          unit: null,
          minimum: null,
          maximum: null,
          enumeration: [],
          defaultValue: null,
          defaultOrigin: null,
          referenceDestinations: [],
          description: null,
          writable: true,
          reason: null,
          current: { state: 'absent' },
          reference: {
            state: 'explicit',
            rawPath: '/Config/EcuC/MotorStatusPdu',
            dest: 'ECUC-CONTAINER-VALUE',
            target: { kind: 'existing', objectId: 'pdu-1' },
          },
          linkedEdit: null,
        },
        {
          fieldId: 'f-com-pdu',
          objectId: 'com-pdu',
          definitionId: 'ComPduIdRef',
          elementKind: 'ECUC-REFERENCE-VALUE',
          kind: 'reference',
          lowerMultiplicity: 1,
          upperMultiplicity: 1,
          unit: null,
          minimum: null,
          maximum: null,
          enumeration: [],
          defaultValue: null,
          defaultOrigin: null,
          referenceDestinations: [],
          description: null,
          writable: true,
          reason: null,
          current: { state: 'absent' },
          reference: {
            state: 'explicit',
            rawPath: '/Config/EcuC/MotorStatusPdu',
            dest: 'ECUC-CONTAINER-VALUE',
            target: { kind: 'existing', objectId: 'pdu-1' },
          },
          linkedEdit: null,
        },
        {
          fieldId: 'f-com-sig',
          objectId: 'com-pdu',
          definitionId: 'ComIPduSignalRef',
          elementKind: 'ECUC-REFERENCE-VALUE',
          kind: 'reference',
          lowerMultiplicity: 1,
          upperMultiplicity: 1,
          unit: null,
          minimum: null,
          maximum: null,
          enumeration: [],
          defaultValue: null,
          defaultOrigin: null,
          referenceDestinations: [],
          description: null,
          writable: true,
          reason: null,
          current: { state: 'absent' },
          reference: {
            state: 'explicit',
            rawPath: '/Config/Com/WorkMode',
            dest: 'ECUC-CONTAINER-VALUE',
            target: { kind: 'existing', objectId: 'sig-mode' },
          },
          linkedEdit: null,
        },
      ],
      references: [],
    });

    const model = buildCommunicationModel(
      projection,
      null,
      [],
      new Map(),
      null,
      parseDbcSignalMetadataFromArxml(SAMPLE_EXTRACT_XML),
      parseDbcFrameMetadataFromArxml(SAMPLE_EXTRACT_XML),
    );
    expect(model.frames).toHaveLength(1);
    expect(model.frames[0].comment).toBe('电机实时状态与热保护监控报文');
    expect(model.frames[0].signals[0].comment).toBe('电机工作模式状态字');
    expect(model.frames[0].signals[0].valueDescriptions).toHaveLength(3);
  });
});

describe('Communication Matrix renders Chinese CM_ BO_, CM_ SG_, and VAL_ cleanly in zh-CN and en', () => {
  test.each(['zh-CN', 'en'])(
    '%s: displays frame comment, signal comment, and VAL_ chips',
    async (lang) => {
      previewLanguage(lang);
      native.invoke.mockResolvedValue({ value: SAMPLE_EXTRACT_XML });

      const projection = mockProjection({
        sources: [
          { sourceId: 's-ext', path: 'extract.arxml', sha256: `sha-${lang}`, readonly: false },
        ],
        objects: [
          {
            objectId: 'canif-rx',
            parentId: null,
            sourceId: 's-ecuc',
            path: '/Config/CanIf/MotorStatusRx',
            shortName: 'MotorStatusRx',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCfg',
            writable: true,
            reason: null,
          },
          {
            objectId: 'pdu-1',
            parentId: null,
            sourceId: 's-ecuc',
            path: '/Config/EcuC/MotorStatusPdu',
            shortName: 'MotorStatusPdu',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/EcucDefs/EcuC/Pdu',
            writable: true,
            reason: null,
          },
          {
            objectId: 'com-pdu',
            parentId: null,
            sourceId: 's-ecuc',
            path: '/Config/Com/MotorStatus',
            shortName: 'MotorStatus',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/EcucDefs/Com/ComIPdu',
            writable: true,
            reason: null,
          },
          {
            objectId: 'sig-mode',
            parentId: null,
            sourceId: 's-ecuc',
            path: '/Config/Com/WorkMode',
            shortName: 'WorkMode',
            kind: 'ECUC-CONTAINER-VALUE',
            definitionId: '/AUTOSAR/EcucDefs/Com/ComSignal',
            writable: true,
            reason: null,
          },
        ],
        fields: [
          {
            fieldId: 'f-rx-pdu',
            objectId: 'canif-rx',
            definitionId: 'CanIfRxPduRef',
            elementKind: 'ECUC-REFERENCE-VALUE',
            kind: 'reference',
            lowerMultiplicity: 1,
            upperMultiplicity: 1,
            unit: null,
            minimum: null,
            maximum: null,
            enumeration: [],
            defaultValue: null,
            defaultOrigin: null,
            referenceDestinations: [],
            description: null,
            writable: true,
            reason: null,
            current: { state: 'absent' },
            reference: {
              state: 'explicit',
              rawPath: '/Config/EcuC/MotorStatusPdu',
              dest: 'ECUC-CONTAINER-VALUE',
              target: { kind: 'existing', objectId: 'pdu-1' },
            },
            linkedEdit: null,
          },
          {
            fieldId: 'f-com-pdu',
            objectId: 'com-pdu',
            definitionId: 'ComPduIdRef',
            elementKind: 'ECUC-REFERENCE-VALUE',
            kind: 'reference',
            lowerMultiplicity: 1,
            upperMultiplicity: 1,
            unit: null,
            minimum: null,
            maximum: null,
            enumeration: [],
            defaultValue: null,
            defaultOrigin: null,
            referenceDestinations: [],
            description: null,
            writable: true,
            reason: null,
            current: { state: 'absent' },
            reference: {
              state: 'explicit',
              rawPath: '/Config/EcuC/MotorStatusPdu',
              dest: 'ECUC-CONTAINER-VALUE',
              target: { kind: 'existing', objectId: 'pdu-1' },
            },
            linkedEdit: null,
          },
          {
            fieldId: 'f-com-sig',
            objectId: 'com-pdu',
            definitionId: 'ComIPduSignalRef',
            elementKind: 'ECUC-REFERENCE-VALUE',
            kind: 'reference',
            lowerMultiplicity: 1,
            upperMultiplicity: 1,
            unit: null,
            minimum: null,
            maximum: null,
            enumeration: [],
            defaultValue: null,
            defaultOrigin: null,
            referenceDestinations: [],
            description: null,
            writable: true,
            reason: null,
            current: { state: 'absent' },
            reference: {
              state: 'explicit',
              rawPath: '/Config/Com/WorkMode',
              dest: 'ECUC-CONTAINER-VALUE',
              target: { kind: 'existing', objectId: 'sig-mode' },
            },
            linkedEdit: null,
          },
        ],
        references: [],
      });

      const controller = withCommands(
        mockController({
          workspace: mockWorkspace(),
          projection,
        }),
      );

      const view = render(React.createElement(CommunicationView, { controller }));

      await waitFor(() => {
        expect(view.getByTestId('comm-frame-comment').textContent).toContain(
          '电机实时状态与热保护监控报文',
        );
      });
      expect(view.getByTestId('comm-signal-comment-WorkMode').textContent).toBe(
        '电机工作模式状态字',
      );
      expect(view.getByTestId('comm-signal-val-badge-WorkMode')).toBeTruthy();
      const valList = view.getByTestId('comm-signal-val-list').textContent ?? '';
      expect(valList).toContain('关闭');
      expect(valList).toContain('开启');
      expect(valList).toContain('故障');
      expect(view.container.querySelectorAll('select')).toHaveLength(0);
    },
  );
});

function DialogHarness({ controller }) {
  const locale = useLocale();
  return React.createElement(DbcDeltaDialog, { controller, locale });
}

describe('Manual encoding selector across DBC delta, channel-add, and project import UI', () => {
  test('DbcDeltaDialog renders Radix SelectField (zero native <select>), shows detected encoding, and re-runs preview on change', () => {
    previewLanguage('zh-CN');
    const previewDbcDeltaUpdate = vi.fn();
    const setDbcDeltaEncoding = vi.fn();
    const previewDbcChannelAddition = vi.fn();
    const setDbcAddEncoding = vi.fn();

    const controller = mockController({
      dbcDeltaOpen: true,
      dbcDialogMode: 'delta',
      dbcDeltaChannels: [
        {
          channelName: 'CAN0',
          clusterShortName: 'CAN0Cluster',
          clusterPath: '/Extract/CAN0Cluster',
          nominalBitrate: 500000,
          fdEnabled: false,
          frameCount: 1,
          signalCount: 2,
          defaultEcuNode: 'BodyEcu',
        },
      ],
      dbcDeltaTargetChannel: '/Extract/CAN0Cluster',
      dbcDeltaPath: '/inputs/motor_gbk.dbc',
      dbcDeltaEcuNode: 'BodyEcu',
      dbcDeltaEncoding: 'auto',
      dbcDeltaPreviewInputs: {
        targetChannel: '/Extract/CAN0Cluster',
        dbcPath: '/inputs/motor_gbk.dbc',
        ecuNode: 'BodyEcu',
        encoding: 'auto',
      },
      dbcDeltaPreview: {
        revision: 'rev-1',
        targetChannel: 'CAN0',
        clusterShortName: 'CAN0Cluster',
        clusterPath: '/Extract/CAN0Cluster',
        dbcPath: '/inputs/motor_gbk.dbc',
        ecuNode: 'BodyEcu',
        availableEcuNodes: ['BodyEcu'],
        dbcFileName: 'motor_gbk.dbc',
        detectedEncoding: 'gb18030',
        stats: {
          addedMessages: 0,
          modifiedMessages: 1,
          removedMessages: 0,
          addedSignals: 0,
          modifiedSignals: 1,
          removedSignals: 0,
          unchangedMessages: 0,
          unchangedSignals: 0,
        },
        hasChanges: true,
        canApply: true,
        messages: [
          {
            kind: 'modified',
            name: 'MotorStatus',
            previousName: null,
            canId: 256,
            extended: false,
            fd: false,
            dlc: 8,
            direction: 'rx',
            fields: [{ field: 'comment', before: '旧状态', after: '电机实时状态' }],
            signals: [
              {
                kind: 'modified',
                name: 'WorkMode',
                previousName: null,
                direction: 'rx',
                startBit: 16,
                bitLength: 4,
                fields: [{ field: 'valueTable', before: '—', after: '0=关闭, 1=开启' }],
              },
            ],
          },
        ],
        referenceImpacts: [],
        conflicts: [],
        unsupportedItems: [],
        preserved: { otherChannels: [], preservedModules: [], diagnosticFrames: [] },
        files: [{ path: 'extract.arxml', changed: true, before: '', after: '' }],
      },
      previewDbcDeltaUpdate,
      setDbcDeltaEncoding,
      previewDbcChannelAddition,
      setDbcAddEncoding,
      closeDbcDeltaUpdate: vi.fn(),
      confirmDbcDeltaUpdate: vi.fn(),
      confirmDbcChannelAddition: vi.fn(),
      setDbcDialogMode: vi.fn(),
    });

    const view = render(React.createElement(DialogHarness, { controller }));
    expect(document.querySelectorAll('select')).toHaveLength(0);
    expect(view.getByTestId('dbc-delta-detected-encoding').textContent).toBe('GB18030 (GBK)');
    expect(document.body.textContent).toContain('注释');
    expect(document.body.textContent).toContain('值描述表');
    expect(document.body.textContent).toContain('电机实时状态');

    const encTrigger = document.querySelector('[data-select-name="dbcDeltaEncoding"]');
    expect(encTrigger).not.toBeNull();
    fireEvent.click(encTrigger);
    const sjisOption = document.querySelector('[data-select-option-value="shift_jis"]');
    expect(sjisOption).not.toBeNull();
    fireEvent.click(sjisOption);
    expect(setDbcDeltaEncoding).toHaveBeenCalledWith('shift_jis');
    expect(previewDbcDeltaUpdate).toHaveBeenCalledWith({ encoding: 'shift_jis' });
  });

  test('SourceEntry DBC import mode renders Radix encoding selector and decoded comment preview', () => {
    previewLanguage('en');
    const selectDbcEncoding = vi.fn();
    const controller = withCommands(
      mockController({
        workspace: null,
        source: 'dbc',
        dbcChannels: [{ channelName: 'MainCan', path: '/inputs/motor_gbk.dbc' }],
        dbcEncoding: 'auto',
        dbcInspection: {
          nodes: ['BodyEcu'],
          selectedEcuNode: 'BodyEcu',
          ecuTxPeriodMs: 10,
          channels: [
            {
              channelName: 'MainCan',
              sourceId: 'dbc:channel:MainCan',
              fileName: 'motor_gbk.dbc',
              detectedEncoding: 'gb18030',
              nominalBitrate: 500000,
              fdEnabled: false,
              dataBitrate: null,
              nodes: ['BodyEcu'],
              totalMessages: 1,
              rxMessages: 1,
              txMessages: 0,
              rxSignals: 1,
              txSignals: 0,
              messages: [
                {
                  name: 'MotorStatus',
                  sourceId: 'dbc:frame:MainCan:std:0x100',
                  canId: 256,
                  extended: false,
                  fd: false,
                  dlc: 8,
                  transmitter: 'Inverter',
                  direction: 'rx',
                  cycleTimeMs: 20,
                  mappedSignalCount: 1,
                  totalSignalCount: 1,
                  comment: '电机实时状态',
                  signals: [
                    {
                      name: 'StatorTemp',
                      sourceId: 'dbc:signal:MainCan:std:0x100:StatorTemp',
                      direction: 'rx',
                      startBit: 0,
                      bitLength: 8,
                      bigEndian: false,
                      signed: false,
                      nativeType: 'uint8',
                      factor: 1,
                      offset: -40,
                      unit: '°C',
                      timeoutMs: 500,
                      supported: true,
                      comment: '定子绕组温度',
                      valueDescriptions: [],
                    },
                  ],
                },
              ],
            },
          ],
          totalMessages: 1,
          totalSignals: 1,
          rxMessages: 1,
          txMessages: 0,
          rxSignals: 1,
          txSignals: 0,
          unsupportedItems: [],
          conflicts: [],
          canImport: true,
        },
        selectDbcEncoding,
        selectDbcEcuNode: vi.fn(),
        inspectDbcImport: vi.fn(),
      }),
    );

    const view = render(React.createElement(SourceEntry, { controller, logo: 'logo.svg' }));
    expect(view.container.querySelectorAll('select')).toHaveLength(0);
    expect(view.getByTestId('dbc-detected-encoding').textContent).toBe('GB18030 (GBK)');
    expect(view.getByTestId('dbc-import-comments-preview').textContent).toContain('电机实时状态');
    expect(view.getByTestId('dbc-import-comments-preview').textContent).toContain('定子绕组温度');

    const encTrigger = view.container.querySelector('[data-select-name="dbcImportEncoding"]');
    expect(encTrigger).not.toBeNull();
    fireEvent.click(encTrigger);
    const big5Option = document.querySelector('[data-select-option-value="big5"]');
    expect(big5Option).not.toBeNull();
    fireEvent.click(big5Option);
    expect(selectDbcEncoding).toHaveBeenCalledWith('big5');
  });

  test('DbcDeltaDialog.css and CommunicationView.css enforce zero border-left-width >= 2px', () => {
    const deltaCss = readFileSync('src/features/project/DbcDeltaDialog.css', 'utf8');
    const commCss = readFileSync('src/features/views/CommunicationView.css', 'utf8');
    expect(deltaCss).not.toMatch(/border-left-width\s*:\s*[2-9]\d*px/);
    expect(commCss).not.toMatch(/border-left-width\s*:\s*[2-9]\d*px/);
  });

  test('DbcChannelAddPane invalidates stale preview when encoding changes so confirm button stays disabled until re-previewed', () => {
    previewLanguage('zh-CN');
    const previewDbcChannelAddition = vi.fn();
    const setDbcAddEncoding = vi.fn();

    const makeAddController = (dbcAddEncoding) =>
      mockController({
        dbcDeltaOpen: true,
        dbcDialogMode: 'add',
        dbcDeltaChannels: [],
        dbcAddPath: '/inputs/aux_gbk.dbc',
        dbcAddChannelName: 'AuxCan',
        dbcAddEcuNode: 'BodyEcu',
        dbcAddFdMode: 'auto',
        dbcAddNominalBitrate: '',
        dbcAddDataBitrate: '',
        dbcAddEncoding,
        dbcAddPreviewInputs: {
          dbcPath: '/inputs/aux_gbk.dbc',
          channelName: 'AuxCan',
          ecuNode: 'BodyEcu',
          fdMode: 'auto',
          nominalBitrate: '',
          dataBitrate: '',
          encoding: 'auto',
        },
        dbcAddPreview: {
          revision: 'rev-add-1',
          channelName: 'AuxCan',
          clusterShortName: 'AuxCanCluster',
          ecuNode: 'BodyEcu',
          availableEcuNodes: ['BodyEcu'],
          dbcFileName: 'aux_gbk.dbc',
          detectedEncoding: 'gb18030',
          fdEnabled: false,
          nominalBitrate: 500000,
          dataBitrate: null,
          assignedControllerId: 1,
          assignedCanIfCtrlId: 1,
          rxFrameCount: 1,
          txFrameCount: 0,
          mappedSignalCount: 1,
          remappedNames: [],
          findings: [],
          preserved: { otherChannels: [], preservedModules: [], diagnosticFrames: [] },
          messages: [
            {
              name: 'AuxStatus',
              canId: 512,
              extended: false,
              fd: false,
              dlc: 8,
              direction: 'rx',
              comment: '辅助状态报文',
              signals: [],
            },
          ],
          files: [{ path: 'extract.arxml', changed: true, before: '', after: '' }],
          canApply: true,
        },
        setDbcAddEncoding,
        previewDbcChannelAddition,
        closeDbcDeltaUpdate: vi.fn(),
        confirmDbcDeltaUpdate: vi.fn(),
        confirmDbcChannelAddition: vi.fn(),
        setDbcDialogMode: vi.fn(),
        setDbcAddPath: vi.fn(),
        setDbcAddChannelName: vi.fn(),
        setDbcAddEcuNode: vi.fn(),
        setDbcAddFdMode: vi.fn(),
        setDbcAddNominalBitrate: vi.fn(),
        setDbcAddDataBitrate: vi.fn(),
        pickDbcAddFile: vi.fn(),
      });

    const view = render(
      React.createElement(DialogHarness, { controller: makeAddController('auto') }),
    );
    expect(document.querySelectorAll('select')).toHaveLength(0);
    const confirmBtnBefore = view.getByTestId('dbc-add-confirm-btn');
    expect(confirmBtnBefore.disabled).toBe(false);

    // Changing encoding triggers setDbcAddEncoding + re-preview with the new encoding.
    const encTrigger = document.querySelector('[data-select-name="dbcAddEncoding"]');
    expect(encTrigger).not.toBeNull();
    fireEvent.click(encTrigger);
    const gbOption = document.querySelector('[data-select-option-value="gb18030"]');
    expect(gbOption).not.toBeNull();
    fireEvent.click(gbOption);
    expect(setDbcAddEncoding).toHaveBeenCalledWith('gb18030');
    expect(previewDbcChannelAddition).toHaveBeenCalledWith({ encoding: 'gb18030' });

    // While dbcAddEncoding differs from the bound dbcAddPreviewInputs.encoding, confirm must be disabled.
    view.rerender(React.createElement(DialogHarness, { controller: makeAddController('gb18030') }));
    const confirmBtnStale = view.getByTestId('dbc-add-confirm-btn');
    expect(confirmBtnStale.disabled).toBe(true);
  });

  test('Communication Matrix bounds long comments and >4 VAL_ entries with expand-on-demand toggles', async () => {
    previewLanguage('zh-CN');
    const longFrameComment =
      '电机控制主状态监控报文，用于上报实时转速、工作模式状态字、母线电流告警与定子绕组温度热保护诊断信息，超出阈值时触发限扭保护策略';
    const longSignalComment =
      '工作模式复合状态字，反映控制器当前处于关闭、预充、待机、正常驱动、限扭降额、热保护或故障锁存等完整运行阶段';
    const manyVals = Array.from({ length: 8 }, (_, idx) => ({
      value: idx,
      description: `运行状态_${idx}`,
    }));
    const stressExtractXml = `<?xml version='1.0' encoding='utf-8'?>
<AUTOSAR xmlns="http://autosar.org/schema/r4.0">
  <AR-PACKAGES>
    <AR-PACKAGE>
      <SHORT-NAME>Extract</SHORT-NAME>
      <ELEMENTS>
        <CAN-FRAME>
          <SHORT-NAME>MotorStatusFrame</SHORT-NAME>
          <ADMIN-DATA><SDGS><SDG GID="DbcSource">
            <SD GID="messageName">MotorStatus</SD>
            <SD GID="comment">${longFrameComment}</SD>
          </SDG></SDGS></ADMIN-DATA>
        </CAN-FRAME>
        <I-SIGNAL>
          <SHORT-NAME>WorkModeSignal</SHORT-NAME>
          <ADMIN-DATA><SDGS><SDG GID="DbcSource">
            <SD GID="signalName">WorkMode</SD>
            <SD GID="comment">${longSignalComment}</SD>
            <SD GID="valueTable">${JSON.stringify(manyVals)}</SD>
          </SDG></SDGS></ADMIN-DATA>
        </I-SIGNAL>
      </ELEMENTS>
    </AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>`;

    native.invoke.mockResolvedValue({ value: stressExtractXml });
    const projection = mockProjection({
      sources: [
        { sourceId: 's-ext', path: 'extract.arxml', sha256: 'sha-stress', readonly: false },
      ],
      objects: [
        {
          objectId: 'canif-rx',
          parentId: null,
          sourceId: 's-ecuc',
          path: '/Config/CanIf/MotorStatusRx',
          shortName: 'MotorStatusRx',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/CanIf/CanIfRxPduCfg',
          writable: true,
          reason: null,
        },
        {
          objectId: 'pdu-1',
          parentId: null,
          sourceId: 's-ecuc',
          path: '/Config/EcuC/MotorStatusPdu',
          shortName: 'MotorStatusPdu',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/EcuC/Pdu',
          writable: true,
          reason: null,
        },
        {
          objectId: 'com-pdu',
          parentId: null,
          sourceId: 's-ecuc',
          path: '/Config/Com/MotorStatus',
          shortName: 'MotorStatus',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComIPdu',
          writable: true,
          reason: null,
        },
        {
          objectId: 'sig-mode',
          parentId: null,
          sourceId: 's-ecuc',
          path: '/Config/Com/WorkMode',
          shortName: 'WorkMode',
          kind: 'ECUC-CONTAINER-VALUE',
          definitionId: '/AUTOSAR/EcucDefs/Com/ComSignal',
          writable: true,
          reason: null,
        },
      ],
      fields: [
        {
          fieldId: 'f-rx-pdu',
          objectId: 'canif-rx',
          definitionId: 'CanIfRxPduRef',
          elementKind: 'ECUC-REFERENCE-VALUE',
          kind: 'reference',
          lowerMultiplicity: 1,
          upperMultiplicity: 1,
          unit: null,
          minimum: null,
          maximum: null,
          enumeration: [],
          defaultValue: null,
          defaultOrigin: null,
          referenceDestinations: [],
          description: null,
          writable: true,
          reason: null,
          current: { state: 'absent' },
          reference: {
            state: 'explicit',
            rawPath: '/Config/EcuC/MotorStatusPdu',
            dest: 'ECUC-CONTAINER-VALUE',
            target: { kind: 'existing', objectId: 'pdu-1' },
          },
          linkedEdit: null,
        },
        {
          fieldId: 'f-com-pdu',
          objectId: 'com-pdu',
          definitionId: 'ComPduIdRef',
          elementKind: 'ECUC-REFERENCE-VALUE',
          kind: 'reference',
          lowerMultiplicity: 1,
          upperMultiplicity: 1,
          unit: null,
          minimum: null,
          maximum: null,
          enumeration: [],
          defaultValue: null,
          defaultOrigin: null,
          referenceDestinations: [],
          description: null,
          writable: true,
          reason: null,
          current: { state: 'absent' },
          reference: {
            state: 'explicit',
            rawPath: '/Config/EcuC/MotorStatusPdu',
            dest: 'ECUC-CONTAINER-VALUE',
            target: { kind: 'existing', objectId: 'pdu-1' },
          },
          linkedEdit: null,
        },
        {
          fieldId: 'f-com-sig',
          objectId: 'com-pdu',
          definitionId: 'ComIPduSignalRef',
          elementKind: 'ECUC-REFERENCE-VALUE',
          kind: 'reference',
          lowerMultiplicity: 1,
          upperMultiplicity: 1,
          unit: null,
          minimum: null,
          maximum: null,
          enumeration: [],
          defaultValue: null,
          defaultOrigin: null,
          referenceDestinations: [],
          description: null,
          writable: true,
          reason: null,
          current: { state: 'absent' },
          reference: {
            state: 'explicit',
            rawPath: '/Config/Com/WorkMode',
            dest: 'ECUC-CONTAINER-VALUE',
            target: { kind: 'existing', objectId: 'sig-mode' },
          },
          linkedEdit: null,
        },
      ],
      references: [],
    });

    const controller = withCommands(mockController({ workspace: mockWorkspace(), projection }));
    const view = render(React.createElement(CommunicationView, { controller }));

    await waitFor(() => {
      expect(view.getByTestId('comm-frame-comment-toggle')).toBeTruthy();
    });

    const frameToggle = view.getByTestId('comm-frame-comment-toggle');
    expect(frameToggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(frameToggle);
    expect(frameToggle.getAttribute('aria-expanded')).toBe('true');

    const metaToggle = view.getByTestId('comm-selected-meta-toggle');
    expect(metaToggle.getAttribute('aria-expanded')).toBe('false');
    expect(
      view.getByTestId('comm-signal-val-list').querySelectorAll('.comm-val-chip'),
    ).toHaveLength(4);
    fireEvent.click(metaToggle);
    expect(metaToggle.getAttribute('aria-expanded')).toBe('true');
    expect(
      view.getByTestId('comm-signal-val-list').querySelectorAll('.comm-val-chip'),
    ).toHaveLength(8);
  });
});
