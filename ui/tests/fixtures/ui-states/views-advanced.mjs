/**
 * UI State Fixtures for Views 5-8 + 3 Heavy Modal Sub-States:
 *   5. diagnostics (empty, stress-full, stress-dem, stress-nvm)
 *   6. system-io (normal, stress-tree)
 *   7. delivery (standalone, config-only-sdk, external-sdk-release-diagnostic, external-sdk-release-override, external-sdk-release-ready)
 *   8. testbench (blocked, running-stress)
 *   9. modal (dbc-delta, export-handoff, event-binding)
 */
import {
  FROZEN_TIMESTAMP_MS,
  makeCapabilities,
  makeField,
  makeGenerationPreview,
  makeIntegrationInspection,
  makeModuleObject,
  makeObject,
  makeProjection,
  makeRefField,
  makeSavePreview,
  makeToolchainDoctorReport,
  makeTreeOpenLocalStorage,
  makeWorkspace,
} from './helpers.mjs';
import {
  buildAssemblyHandlers,
  buildCanFdStressScenario,
  buildMultiSwcAssemblyProjection,
  SCHED_MULTI_SWC_CONSTANTS,
} from './views-basic.mjs';

/**
 * Builds a comprehensive Diagnostics projection (Dcm DIDs + Security + Dem FreezeFrame Aging + NvM Long Names + ODX-D).
 */
export function buildDiagnosticsStressProjection() {
  const objects = [
    makeModuleObject('Os'),
    makeModuleObject('Dcm'),
    makeModuleObject('CanTp'),
    makeModuleObject('Dem'),
    makeModuleObject('NvM'),
    makeModuleObject('Fee'),
    // Dcm buffer & sessions
    makeObject(
      'dcm-dsl-buf',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsl/DcmDslBuffer_Main',
      'DcmDslBuffer_Main',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsl/DcmDslBuffer',
    ),
    makeObject(
      'dcm-sess-def',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DefaultSession',
      'DefaultSession',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow',
    ),
    makeObject(
      'dcm-sess-ext',
      'mod-dcm',
      '/Configuration/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/ExtendedSession',
      'ExtendedSession',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow',
    ),
    // Dcm Services (0x10, 0x22, 0x2E, 0x27, 0x31, 0x19, 0x14, 0x3E)
    makeObject(
      'dcm-svc-10',
      'mod-dcm',
      '/Configuration/Dcm/Svc_10',
      'Svc_10',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService',
    ),
    makeObject(
      'dcm-svc-22',
      'mod-dcm',
      '/Configuration/Dcm/Svc_22',
      'Svc_22',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService',
    ),
    makeObject(
      'dcm-svc-2e',
      'mod-dcm',
      '/Configuration/Dcm/Svc_2E',
      'Svc_2E',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService',
    ),
    makeObject(
      'dcm-svc-27',
      'mod-dcm',
      '/Configuration/Dcm/Svc_27',
      'Svc_27',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService',
    ),
    makeObject(
      'dcm-svc-19',
      'mod-dcm',
      '/Configuration/Dcm/Svc_19',
      'Svc_19',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService',
    ),
    makeObject(
      'dcm-svc-14',
      'mod-dcm',
      '/Configuration/Dcm/Svc_14',
      'Svc_14',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService',
    ),
    makeObject(
      'dcm-svc-3e',
      'mod-dcm',
      '/Configuration/Dcm/Svc_3E',
      'Svc_3E',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsd/DcmDsdServiceTable/DcmDsdService',
    ),
    // Security row
    makeObject(
      'dcm-sec-1',
      'mod-dcm',
      '/Configuration/Dcm/Security/Level1_DiagnosticCalibrationUnlock',
      'Level1_DiagnosticCalibrationUnlock',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSecurity/DcmDspSecurityRow',
    ),
    // DcmDspData & DIDs
    makeObject(
      'dcm-data-vin',
      'mod-dcm',
      '/Configuration/Dcm/DspData/Data_VehicleIdentificationNumber_17B',
      'Data_VehicleIdentificationNumber_17B',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData',
    ),
    makeObject(
      'dcm-data-spd',
      'mod-dcm',
      '/Configuration/Dcm/DspData/Data_BatteryPackStateOfChargePct',
      'Data_BatteryPackStateOfChargePct',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspData',
    ),
    makeObject(
      'dcm-didinfo-1',
      'mod-dcm',
      '/Configuration/Dcm/DidInfo/DidInfo_VIN',
      'DidInfo_VIN',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo',
    ),
    makeObject(
      'dcm-didinfo-1-r',
      'dcm-didinfo-1',
      '/Configuration/Dcm/DidInfo/DidInfo_VIN/Read',
      'Read',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidAccess/DcmDspDidRead',
    ),
    makeObject(
      'dcm-didinfo-1-w',
      'dcm-didinfo-1',
      '/Configuration/Dcm/DidInfo/DidInfo_VIN/Write',
      'Write',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDidInfo/DcmDspDidAccess/DcmDspDidWrite',
    ),
    makeObject(
      'dcm-did-vin',
      'mod-dcm',
      '/Configuration/Dcm/Dids/DID_F190_VehicleIdentificationNumber',
      'DID_F190_VehicleIdentificationNumber',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
    ),
    makeObject(
      'dcm-did-vin-sig',
      'dcm-did-vin',
      '/Configuration/Dcm/Dids/DID_F190_VehicleIdentificationNumber/Sig_VIN',
      'Sig_VIN',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
    ),
    makeObject(
      'dcm-did-soc',
      'mod-dcm',
      '/Configuration/Dcm/Dids/DID_2201_BatteryPackStateOfCharge',
      'DID_2201_BatteryPackStateOfCharge',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
    ),
    makeObject(
      'dcm-did-soc-sig',
      'dcm-did-soc',
      '/Configuration/Dcm/Dids/DID_2201_BatteryPackStateOfCharge/Sig_SOC',
      'Sig_SOC',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
    ),
    // Dem ConfigSet, Cycle, DTC, FreezeFrame & Aging
    makeObject(
      'dem-cfg',
      'mod-dem',
      '/Configuration/Dem/DemConfigSet',
      'DemConfigSet',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet',
    ),
    makeObject(
      'dem-cyc-ign',
      'mod-dem',
      '/Configuration/Dem/DemGeneral/DemOpCycle_IgnitionCycle',
      'DemOpCycle_IgnitionCycle',
      '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemOperationCycle',
    ),
    makeObject(
      'dem-ff-did',
      'mod-dem',
      '/Configuration/Dem/DemGeneral/DemDidClass_SnapshotSpeedTemp',
      'DemDidClass_SnapshotSpeedTemp',
      '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemDidClass',
    ),
    makeObject(
      'dem-ff-cls',
      'mod-dem',
      '/Configuration/Dem/DemGeneral/DemFreezeFrameClass_Powertrain',
      'DemFreezeFrameClass_Powertrain',
      '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemFreezeFrameClass',
    ),
    makeObject(
      'dem-ff-rec',
      'mod-dem',
      '/Configuration/Dem/DemGeneral/DemFFRecNum_01',
      'DemFFRecNum_01',
      '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemFreezeFrameRecNumClass',
    ),
    makeObject(
      'dem-dtc-1',
      'dem-cfg',
      '/Configuration/Dem/DemConfigSet/DTC_PowertrainInverterOverTemp',
      'DTC_PowertrainInverterOverTemp',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC',
    ),
    makeObject(
      'dem-dtc-attr-1',
      'dem-cfg',
      '/Configuration/Dem/DemConfigSet/DTCAttr_PowertrainInverterOverTemp',
      'DTCAttr_PowertrainInverterOverTemp',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTCAttributes',
    ),
    makeObject(
      'dem-ev-1',
      'dem-cfg',
      '/Configuration/Dem/DemConfigSet/Event_PowertrainInverterOverTemperatureFault',
      'Event_PowertrainInverterOverTemperatureFault',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter',
    ),
    makeObject(
      'dem-dtc-2',
      'dem-cfg',
      '/Configuration/Dem/DemConfigSet/DTC_CanBusOffChassisChannel',
      'DTC_CanBusOffChassisChannel',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDTC',
    ),
    makeObject(
      'dem-ev-2',
      'dem-cfg',
      '/Configuration/Dem/DemConfigSet/Event_CanControllerBusOffRecoveryTimeout',
      'Event_CanControllerBusOffRecoveryTimeout',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter',
    ),
    makeObject(
      'dem-deb-cls-1',
      'dem-cfg',
      '/Configuration/Dem/DemConfigSet/DebounceCntStd',
      'DebounceCntStd',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemDebounceCounterBasedClass',
    ),
    makeObject(
      'dem-ev1-deb',
      'dem-ev-1',
      '/Configuration/Dem/DemConfigSet/Event_PowertrainInverterOverTemperatureFault/Debounce',
      'Debounce',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemDebounceAlgorithmClass/DemDebounceCounterBased',
    ),
    makeObject(
      'dem-ev2-deb',
      'dem-ev-2',
      '/Configuration/Dem/DemConfigSet/Event_CanControllerBusOffRecoveryTimeout/Debounce',
      'Debounce',
      '/AUTOSAR/EcucDefs/Dem/DemConfigSet/DemEventParameter/DemDebounceAlgorithmClass/DemDebounceCounterBased',
    ),
    makeObject(
      'dem-ff-rec-item-1',
      'mod-dem',
      '/Configuration/Dem/DemGeneral/DemFFRecItem_01',
      'DemFFRecItem_01',
      '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemFreezeFrameRecordClass',
    ),
    makeObject(
      'dem-de-soc',
      'mod-dem',
      '/Configuration/Dem/DemGeneral/DemDataElem_Soc',
      'DemDataElem_Soc',
      '/AUTOSAR/EcucDefs/Dem/DemGeneral/DemDataElementClass/DemExternalCSDataElementClass',
    ),
    // NvM Common + Multi-Long-Name Blocks
    makeObject(
      'nvm-common',
      'mod-nvm',
      '/Configuration/NvM/NvMCommon',
      'NvMCommon',
      '/AUTOSAR/EcucDefs/NvM/NvMCommon',
    ),
    makeObject(
      'nvm-blk-1',
      'mod-nvm',
      '/Configuration/NvM/NvMBlock_DemPrimaryFaultEventMemoryRecordStorage',
      'NvMBlock_DemPrimaryFaultEventMemoryRecordStorage',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor',
    ),
    makeObject(
      'nvm-blk-2',
      'mod-nvm',
      '/Configuration/NvM/NvMBlock_VehicleIdentificationAndFactoryCalibrationData',
      'NvMBlock_VehicleIdentificationAndFactoryCalibrationData',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor',
    ),
    makeObject(
      'nvm-blk-3',
      'mod-nvm',
      '/Configuration/NvM/NvMBlock_PowertrainTorqueAdaptationRedundantBackup',
      'NvMBlock_PowertrainTorqueAdaptationRedundantBackup',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor',
    ),
  ];

  const fields = [
    makeField(
      'f-dcm-buf',
      'dcm-dsl-buf',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsl/DcmDslBuffer/DcmDslBufferSize',
      'integer',
      '256',
    ),
    makeField(
      'f-sess-def-lvl',
      'dcm-sess-def',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow/DcmDspSessionLevel',
      'integer',
      '1',
    ),
    makeField(
      'f-sess-ext-lvl',
      'dcm-sess-ext',
      '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspSession/DcmDspSessionRow/DcmDspSessionLevel',
      'integer',
      '3',
    ),
    makeField(
      'f-svc-10',
      'dcm-svc-10',
      '/AUTOSAR/EcucDefs/Dcm/DcmDsdService/DcmDsdSidTabServiceId',
      'integer',
      '16',
    ),
    makeField(
      'f-svc-22',
      'dcm-svc-22',
      '/AUTOSAR/EcucDefs/Dcm/DcmDsdService/DcmDsdSidTabServiceId',
      'integer',
      '34',
    ),
    makeField(
      'f-svc-2e',
      'dcm-svc-2e',
      '/AUTOSAR/EcucDefs/Dcm/DcmDsdService/DcmDsdSidTabServiceId',
      'integer',
      '46',
    ),
    makeField(
      'f-svc-27',
      'dcm-svc-27',
      '/AUTOSAR/EcucDefs/Dcm/DcmDsdService/DcmDsdSidTabServiceId',
      'integer',
      '39',
    ),
    makeField(
      'f-svc-19',
      'dcm-svc-19',
      '/AUTOSAR/EcucDefs/Dcm/DcmDsdService/DcmDsdSidTabServiceId',
      'integer',
      '25',
    ),
    makeField(
      'f-svc-14',
      'dcm-svc-14',
      '/AUTOSAR/EcucDefs/Dcm/DcmDsdService/DcmDsdSidTabServiceId',
      'integer',
      '20',
    ),
    makeField(
      'f-svc-3e',
      'dcm-svc-3e',
      '/AUTOSAR/EcucDefs/Dcm/DcmDsdService/DcmDsdSidTabServiceId',
      'integer',
      '62',
    ),
    // Security row fields
    makeField(
      'f-sec-lvl',
      'dcm-sec-1',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspSecurityRow/DcmDspSecurityLevel',
      'integer',
      '1',
    ),
    makeField(
      'f-sec-seed',
      'dcm-sec-1',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspSecurityRow/DcmDspSecuritySeedSize',
      'integer',
      '4',
    ),
    makeField(
      'f-sec-key',
      'dcm-sec-1',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspSecurityRow/DcmDspSecurityKeySize',
      'integer',
      '4',
    ),
    makeField(
      'f-sec-att',
      'dcm-sec-1',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspSecurityRow/DcmDspSecurityNumAttDelay',
      'integer',
      '3',
    ),
    makeField(
      'f-sec-dly',
      'dcm-sec-1',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspSecurityRow/DcmDspSecurityDelayTime',
      'float',
      '10.0',
    ),
    // Data sizes
    makeField(
      'f-data-vin-sz',
      'dcm-data-vin',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspData/DcmDspDataByteSize',
      'integer',
      '17',
    ),
    makeField(
      'f-data-soc-sz',
      'dcm-data-soc',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspData/DcmDspDataByteSize',
      'integer',
      '2',
    ),
    // DIDs
    makeField(
      'f-did-vin-id',
      'dcm-did-vin',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidIdentifier',
      'integer',
      '61840',
    ), // 0xF190
    makeField(
      'f-did-vin-used',
      'dcm-did-vin',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidUsed',
      'boolean',
      'true',
    ),
    makeField(
      'f-did-vin-off',
      'dcm-did-vin-sig',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDidSignal/DcmDspDidDataPos',
      'integer',
      '0',
    ),
    makeField(
      'f-did-soc-id',
      'dcm-did-soc',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidIdentifier',
      'integer',
      '8705',
    ), // 0x2201
    makeField(
      'f-did-soc-used',
      'dcm-did-soc',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidUsed',
      'boolean',
      'true',
    ),
    makeField(
      'f-did-soc-off',
      'dcm-did-soc-sig',
      '/AUTOSAR/EcucDefs/Dcm/DcmDspDidSignal/DcmDspDidDataPos',
      'integer',
      '0',
    ),
    // Dem fields
    makeField(
      'f-dem-cyc-id',
      'dem-cyc-ign',
      '/AUTOSAR/EcucDefs/Dem/DemOperationCycle/DemOperationCycleId',
      'integer',
      '0',
    ),
    makeField(
      'f-dem-ff-did-id',
      'dem-ff-did',
      '/AUTOSAR/EcucDefs/Dem/DemDidClass/DemDidIdentifier',
      'integer',
      '8705',
    ),
    makeField(
      'f-dem-dtc1-val',
      'dem-dtc-1',
      '/AUTOSAR/EcucDefs/Dem/DemDTC/DemDtcValue',
      'integer',
      '1179649',
    ), // 0x120001
    makeField(
      'f-dem-attr1-age',
      'dem-dtc-attr-1',
      '/AUTOSAR/EcucDefs/Dem/DemDTCAttributes/DemAgingCycleCounterThreshold',
      'integer',
      '40',
    ),
    makeField(
      'f-dem-ev1-id',
      'dem-ev-1',
      '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemEventId',
      'integer',
      '1',
    ),
    makeField(
      'f-dem-ev1-th',
      'dem-ev-1',
      '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemEventFailureCycleCounterThreshold',
      'integer',
      '3',
    ),
    makeField(
      'f-dem-dtc2-val',
      'dem-dtc-2',
      '/AUTOSAR/EcucDefs/Dem/DemDTC/DemDtcValue',
      'integer',
      '12582913',
    ), // 0xC00001
    makeField(
      'f-dem-ev2-id',
      'dem-ev-2',
      '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemEventId',
      'integer',
      '2',
    ),
    makeField(
      'f-dem-ev2-th',
      'dem-ev-2',
      '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemEventFailureCycleCounterThreshold',
      'integer',
      '1',
    ),
    makeField(
      'f-dem-ev1-conf',
      'dem-ev-1',
      '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemEventConfirmationThreshold',
      'integer',
      '3',
    ),
    makeField(
      'f-dem-ev2-conf',
      'dem-ev-2',
      '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemEventConfirmationThreshold',
      'integer',
      '1',
    ),
    makeField(
      'f-dem-dtc1-st',
      'dem-dtc-1',
      '/AUTOSAR/EcucDefs/Dem/DemDTC/DemNvStorageStrategy',
      'enumeration',
      'IMMEDIATE_AT_FIRST_OCCURRENCE',
    ),
    makeField(
      'f-dem-dtc2-st',
      'dem-dtc-2',
      '/AUTOSAR/EcucDefs/Dem/DemDTC/DemNvStorageStrategy',
      'enumeration',
      'DURING_SHUTDOWN',
    ),
    makeField(
      'f-dem-deb-f',
      'dem-deb-cls-1',
      '/AUTOSAR/EcucDefs/Dem/DemDebounceCounterBasedClass/DemDebounceCounterFailedThreshold',
      'integer',
      '127',
    ),
    makeField(
      'f-dem-deb-p',
      'dem-deb-cls-1',
      '/AUTOSAR/EcucDefs/Dem/DemDebounceCounterBasedClass/DemDebounceCounterPassedThreshold',
      'integer',
      '-128',
    ),
    makeField(
      'f-dem-deb-inc',
      'dem-deb-cls-1',
      '/AUTOSAR/EcucDefs/Dem/DemDebounceCounterBasedClass/DemDebounceCounterIncrementStepSize',
      'integer',
      '32',
    ),
    makeField(
      'f-dem-deb-dec',
      'dem-deb-cls-1',
      '/AUTOSAR/EcucDefs/Dem/DemDebounceCounterBasedClass/DemDebounceCounterDecrementStepSize',
      'integer',
      '16',
    ),
    makeField(
      'f-dem-ff-rec1-num',
      'dem-ff-rec-item-1',
      '/AUTOSAR/EcucDefs/Dem/DemFreezeFrameRecordClass/DemFreezeFrameRecordNumber',
      'integer',
      '1',
    ),
    makeField(
      'f-dem-de-soc-sz',
      'dem-de-soc',
      '/AUTOSAR/EcucDefs/Dem/DemExternalCSDataElementClass/DemDataElementArraySize',
      'integer',
      '2',
    ),
    makeField(
      'f-dem-ff-did-id',
      'dem-ff-did',
      '/AUTOSAR/EcucDefs/Dem/DemDidClass/DemDidIdentifier',
      'integer',
      '8705',
    ),
    makeRefField(
      'rf-dem-ev1-dtc',
      'dem-ev-1',
      '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemDTCRef',
      'dem-dtc-1',
      '/Configuration/Dem/DemConfigSet/DTC_PowertrainInverterOverTemp',
    ),
    makeRefField(
      'rf-dem-ev2-dtc',
      'dem-ev-2',
      '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemDTCRef',
      'dem-dtc-2',
      '/Configuration/Dem/DemConfigSet/DTC_CanBusOffChassisChannel',
    ),
    makeRefField(
      'rf-dem-dtc1-attr',
      'dem-dtc-1',
      '/AUTOSAR/EcucDefs/Dem/DemDTC/DemDTCAttributesRef',
      'dem-dtc-attr-1',
      '/Configuration/Dem/DemConfigSet/DTCAttr_PowertrainInverterOverTemp',
    ),
    makeRefField(
      'rf-dem-ev1-cyc',
      'dem-ev-1',
      '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemOperationCycleRef',
      'dem-cyc-ign',
      '/Configuration/Dem/DemGeneral/DemOpCycle_IgnitionCycle',
    ),
    makeRefField(
      'rf-dem-ev2-cyc',
      'dem-ev-2',
      '/AUTOSAR/EcucDefs/Dem/DemEventParameter/DemOperationCycleRef',
      'dem-cyc-ign',
      '/Configuration/Dem/DemGeneral/DemOpCycle_IgnitionCycle',
    ),
    makeRefField(
      'rf-dem-ev1-deb',
      'dem-ev1-deb',
      '/AUTOSAR/EcucDefs/Dem/DemDebounceCounterBased/DemDebounceCounterBasedClassRef',
      'dem-deb-cls-1',
      '/Configuration/Dem/DemConfigSet/DebounceCntStd',
    ),
    makeRefField(
      'rf-dem-ev2-deb',
      'dem-ev2-deb',
      '/AUTOSAR/EcucDefs/Dem/DemDebounceCounterBased/DemDebounceCounterBasedClassRef',
      'dem-deb-cls-1',
      '/Configuration/Dem/DemConfigSet/DebounceCntStd',
    ),
    makeRefField(
      'rf-dem-attr-recnum',
      'dem-dtc-attr-1',
      '/AUTOSAR/EcucDefs/Dem/DemDTCAttributes/DemFreezeFrameRecNumClassRef',
      'dem-ff-rec',
      '/Configuration/Dem/DemGeneral/DemFFRecNum_01',
    ),
    makeRefField(
      'rf-dem-attr-ffcls',
      'dem-dtc-attr-1',
      '/AUTOSAR/EcucDefs/Dem/DemDTCAttributes/DemFreezeFrameClassRef',
      'dem-ff-cls',
      '/Configuration/Dem/DemGeneral/DemFreezeFrameClass_Powertrain',
    ),
    makeRefField(
      'rf-dem-recnum-item',
      'dem-ff-rec',
      '/AUTOSAR/EcucDefs/Dem/DemFreezeFrameRecNumClass/DemFreezeFrameRecordClassRef',
      'dem-ff-rec-item-1',
      '/Configuration/Dem/DemGeneral/DemFFRecItem_01',
    ),
    makeRefField(
      'rf-dem-ffcls-did',
      'dem-ff-cls',
      '/AUTOSAR/EcucDefs/Dem/DemFreezeFrameClass/DemDidClassRef',
      'dem-ff-did',
      '/Configuration/Dem/DemGeneral/DemDidClass_SnapshotSpeedTemp',
    ),
    makeRefField(
      'rf-dem-did-de',
      'dem-ff-did',
      '/AUTOSAR/EcucDefs/Dem/DemDidClass/DemDidDataElementClassRef',
      'dem-de-soc',
      '/Configuration/Dem/DemGeneral/DemDataElem_Soc',
    ),
    // NvM fields
    makeField(
      'f-nvm-cfgid',
      'nvm-common',
      '/AUTOSAR/EcucDefs/NvM/NvMCommon/NvMCompiledConfigId',
      'integer',
      '1',
    ),
    makeField(
      'f-nvm-dsbits',
      'nvm-common',
      '/AUTOSAR/EcucDefs/NvM/NvMCommon/NvMDatasetSelectionBits',
      'integer',
      '1',
    ),
    makeField(
      'f-nvm-b1-id',
      'nvm-blk-1',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvramBlockIdentifier',
      'integer',
      '2',
    ),
    makeField(
      'f-nvm-b1-base',
      'nvm-blk-1',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockBaseNumber',
      'integer',
      '2',
    ),
    makeField(
      'f-nvm-b1-len',
      'nvm-blk-1',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockLength',
      'integer',
      '64',
    ),
    makeField(
      'f-nvm-b1-mgmt',
      'nvm-blk-1',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockManagementType',
      'enumeration',
      'NVM_BLOCK_NATIVE',
    ),
    makeField(
      'f-nvm-b1-crc',
      'nvm-blk-1',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockCrcType',
      'enumeration',
      'NVM_CRC16',
    ),
    makeField(
      'f-nvm-b2-id',
      'nvm-blk-2',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvramBlockIdentifier',
      'integer',
      '3',
    ),
    makeField(
      'f-nvm-b2-base',
      'nvm-blk-2',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockBaseNumber',
      'integer',
      '4',
    ),
    makeField(
      'f-nvm-b2-len',
      'nvm-blk-2',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockLength',
      'integer',
      '32',
    ),
    makeField(
      'f-nvm-b2-mgmt',
      'nvm-blk-2',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockManagementType',
      'enumeration',
      'NVM_BLOCK_NATIVE',
    ),
    makeField(
      'f-nvm-b2-crc',
      'nvm-blk-2',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockCrcType',
      'enumeration',
      'NVM_CRC32',
    ),
    makeField(
      'f-nvm-b3-id',
      'nvm-blk-3',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvramBlockIdentifier',
      'integer',
      '4',
    ),
    makeField(
      'f-nvm-b3-base',
      'nvm-blk-3',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockBaseNumber',
      'integer',
      '6',
    ),
    makeField(
      'f-nvm-b3-len',
      'nvm-blk-3',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMNvBlockLength',
      'integer',
      '48',
    ),
    makeField(
      'f-nvm-b3-mgmt',
      'nvm-blk-3',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockManagementType',
      'enumeration',
      'NVM_BLOCK_REDUNDANT',
    ),
    makeField(
      'f-nvm-b3-crc',
      'nvm-blk-3',
      '/AUTOSAR/EcucDefs/NvM/NvMBlockDescriptor/NvMBlockCrcType',
      'enumeration',
      'NVM_CRC16',
    ),
  ];

  const references = [
    { fromObjectId: 'dcm-did-vin', toObjectId: 'dcm-didinfo-1', definitionId: 'DcmDspDidInfoRef' },
    { fromObjectId: 'dcm-did-soc', toObjectId: 'dcm-didinfo-1', definitionId: 'DcmDspDidInfoRef' },
    {
      fromObjectId: 'dcm-didinfo-1-r',
      toObjectId: 'dcm-sess-def',
      definitionId: 'DcmDspDidReadSessionRef',
    },
    {
      fromObjectId: 'dcm-didinfo-1-r',
      toObjectId: 'dcm-sess-ext',
      definitionId: 'DcmDspDidReadSessionRef',
    },
    {
      fromObjectId: 'dcm-didinfo-1-w',
      toObjectId: 'dcm-sess-ext',
      definitionId: 'DcmDspDidWriteSessionRef',
    },
    {
      fromObjectId: 'dcm-didinfo-1-w',
      toObjectId: 'dcm-sec-1',
      definitionId: 'DcmDspDidWriteSecurityLevelRef',
    },
    {
      fromObjectId: 'dcm-did-vin-sig',
      toObjectId: 'dcm-data-vin',
      definitionId: 'DcmDspDidDataRef',
    },
    {
      fromObjectId: 'dcm-did-soc-sig',
      toObjectId: 'dcm-data-soc',
      definitionId: 'DcmDspDidDataRef',
    },
    { fromObjectId: 'dem-ev-1', toObjectId: 'dem-dtc-1', definitionId: 'DemDTCRef' },
    { fromObjectId: 'dem-ev-1', toObjectId: 'dem-cyc-ign', definitionId: 'DemOperationCycleRef' },
    {
      fromObjectId: 'dem-dtc-1',
      toObjectId: 'dem-dtc-attr-1',
      definitionId: 'DemDTCAttributesRef',
    },
    {
      fromObjectId: 'dem-dtc-attr-1',
      toObjectId: 'dem-ff-cls',
      definitionId: 'DemFreezeFrameClassRef',
    },
    {
      fromObjectId: 'dem-dtc-attr-1',
      toObjectId: 'dem-ff-rec',
      definitionId: 'DemFreezeFrameRecNumClassRef',
    },
    { fromObjectId: 'dem-dtc-attr-1', toObjectId: 'dem-cyc-ign', definitionId: 'DemAgingCycleRef' },
    { fromObjectId: 'dem-ff-cls', toObjectId: 'dem-ff-did', definitionId: 'DemDidClassRef' },
    { fromObjectId: 'dem-ev-2', toObjectId: 'dem-dtc-2', definitionId: 'DemDTCRef' },
    { fromObjectId: 'dem-ev-2', toObjectId: 'dem-cyc-ign', definitionId: 'DemOperationCycleRef' },
  ];

  return makeProjection({ objects, fields, references });
}

/**
 * Stateful diagnostics IPC handlers so Script C can create a new DID in real Chromium.
 */
export function buildDiagnosticsHandlers() {
  return {
    diagnostic_defaults: ({ inputFp, reply }) =>
      reply(inputFp, {
        did: 0xf195,
        securityLevel: 2,
        eventId: 3,
        blockId: 5,
        bufferBytes: 256,
        datasetSelectionBits: 1,
      }),
    preview_diagnostic_change: ({ args, inputFp, reply }) => {
      const req = args.request || {};
      const name = req.did?.name || req.createDid?.name || 'DID_F195_SwVersion';
      return reply(inputFp, {
        revision: 'diag-preview-1',
        path: `/Configuration/Dcm/Dids/${name}`,
        removed: [],
        references: [],
        files: [
          {
            path: 'ecuc_dcm.arxml',
            changed: true,
            before: '<DCM-DIDS/>\n',
            after: `<DCM-DIDS><DID>${name}</DID></DCM-DIDS>\n`,
          },
        ],
      });
    },
    apply_diagnostic_change: ({ args, state, inputFp, bumpRev, snapshotForUndo, reply }) => {
      snapshotForUndo('Create diagnostic DID');
      const req = args.request || {};
      const createDid = req.did || req.createDid;
      const didName = createDid?.name || 'DID_F195_SwVersion';
      const didIdNum = createDid?.id ?? createDid?.identifier ?? 0xf195;
      const objId = `dcm-did-created-${didIdNum}`;
      const sigObjId = `${objId}-sig`;
      const path = `/Configuration/Dcm/Dids/${didName}`;
      if (state.projection) {
        state.projection.objects.push(
          makeObject(
            objId,
            'mod-dcm',
            path,
            didName,
            '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid',
          ),
          makeObject(
            sigObjId,
            objId,
            `${path}/Sig_0`,
            'Sig_0',
            '/AUTOSAR/EcucDefs/Dcm/DcmConfigSet/DcmDsp/DcmDspDid/DcmDspDidSignal',
          ),
        );
        state.projection.fields.push(
          makeField(
            `f-${objId}-id`,
            objId,
            '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidIdentifier',
            'integer',
            String(didIdNum),
          ),
          makeField(
            `f-${objId}-used`,
            objId,
            '/AUTOSAR/EcucDefs/Dcm/DcmDspDid/DcmDspDidUsed',
            'boolean',
            'true',
          ),
          makeField(
            `f-${objId}-off`,
            sigObjId,
            '/AUTOSAR/EcucDefs/Dcm/DcmDspDidSignal/DcmDspDidDataPos',
            'integer',
            '0',
          ),
        );
        state.projection.references.push(
          { fromObjectId: objId, toObjectId: 'dcm-didinfo-1', definitionId: 'DcmDspDidInfoRef' },
          { fromObjectId: sigObjId, toObjectId: 'dcm-data-soc', definitionId: 'DcmDspDidDataRef' },
        );
      }
      if (state.workspace) state.workspace.dirty = true;
      bumpRev();
      return reply(inputFp, {
        workspace: state.workspace,
        path,
        historyDepth: state.historyStack.length,
      });
    },
  };
}

/**
 * Builds System & I/O Overview projection (EcuM/WdgM/WdgIf/Wdg/Gpt/IoHwAb/Dio/Adc/Pwm).
 */
export function buildSystemIoProjection({ stressTreeCount = 0 } = {}) {
  const objects = [
    makeModuleObject('EcuM'),
    makeObject(
      'ecum-gen',
      'mod-ecum',
      '/Configuration/EcuM/EcuMGeneral',
      'EcuMGeneral',
      '/AUTOSAR/EcucDefs/EcuM/EcuMGeneral',
    ),
    makeObject(
      'ecum-wk',
      'mod-ecum',
      '/Configuration/EcuM/CanWakeup',
      'CanWakeup',
      '/AUTOSAR/EcucDefs/EcuM/EcuMConfiguration/EcuMCommonConfiguration/EcuMWakeupSource',
    ),
    makeObject(
      'ecum-slp',
      'mod-ecum',
      '/Configuration/EcuM/DeepSleep',
      'DeepSleep',
      '/AUTOSAR/EcucDefs/EcuM/EcuMConfiguration/EcuMCommonConfiguration/EcuMSleepMode',
    ),
    makeModuleObject('WdgM'),
    makeObject(
      'wdgm-se1',
      'mod-wdgm',
      '/Configuration/WdgM/SE_ChassisCtrl',
      'SE_ChassisCtrl',
      '/AUTOSAR/EcucDefs/WdgM/WdgMGeneral/WdgMSupervisedEntity',
    ),
    makeObject(
      'wdgm-cp1',
      'wdgm-se1',
      '/Configuration/WdgM/SE_ChassisCtrl/CP_Start',
      'CP_Start',
      '/AUTOSAR/EcucDefs/WdgM/WdgMGeneral/WdgMSupervisedEntity/WdgMCheckpoint',
    ),
    makeObject(
      'wdgm-w0',
      'mod-wdgm',
      '/Configuration/WdgM/WdgDevice_0',
      'WdgDevice_0',
      '/AUTOSAR/EcucDefs/WdgM/WdgMGeneral/WdgMWatchdog',
    ),
    makeModuleObject('WdgIf'),
    makeObject(
      'wdgif-dev0',
      'mod-wdgif',
      '/Configuration/WdgIf/WdgIfDevice_0',
      'WdgIfDevice_0',
      '/AUTOSAR/EcucDefs/WdgIf/WdgIfDevice',
    ),
    makeModuleObject('Wdg'),
    makeObject(
      'wdg-gen',
      'mod-wdg',
      '/Configuration/Wdg/WdgGeneral',
      'WdgGeneral',
      '/AUTOSAR/EcucDefs/Wdg/WdgGeneral',
    ),
    makeObject(
      'wdg-pub',
      'mod-wdg',
      '/Configuration/Wdg/WdgPublishedInformation',
      'WdgPublishedInformation',
      '/AUTOSAR/EcucDefs/Wdg/WdgPublishedInformation',
    ),
    makeModuleObject('Gpt'),
    makeObject(
      'gpt-ch0',
      'mod-gpt',
      '/Configuration/Gpt/GptChannel_1msTick',
      'GptChannel_1msTick',
      '/AUTOSAR/EcucDefs/Gpt/GptChannelConfigSet/GptChannelConfiguration',
    ),
    makeModuleObject('IoHwAb'),
    makeObject(
      'io-dig0',
      'mod-iohwab',
      '/Configuration/IoHwAb/BrakePedalSwitch',
      'BrakePedalSwitch',
      '/AUTOSAR/EcucDefs/IoHwAb/IoHwAbConfigSet/IoHwAbDigitalSignal',
    ),
    makeModuleObject('Dio'),
    makeObject(
      'dio-p0',
      'mod-dio',
      '/Configuration/Dio/PortA',
      'PortA',
      '/AUTOSAR/EcucDefs/Dio/DioConfig/DioPort',
    ),
    makeObject(
      'dio-c0',
      'dio-p0',
      '/Configuration/Dio/PortA/Pin0_BrakeSw',
      'Pin0_BrakeSw',
      '/AUTOSAR/EcucDefs/Dio/DioConfig/DioPort/DioChannel',
    ),
    makeModuleObject('Adc'),
    makeObject(
      'adc-u0',
      'mod-adc',
      '/Configuration/Adc/AdcHwUnit_0',
      'AdcHwUnit_0',
      '/AUTOSAR/EcucDefs/Adc/AdcConfigSet/AdcHwUnit',
    ),
    makeObject(
      'adc-g0',
      'adc-u0',
      '/Configuration/Adc/AdcHwUnit_0/AdcGroup_BatteryVoltage',
      'AdcGroup_BatteryVoltage',
      '/AUTOSAR/EcucDefs/Adc/AdcConfigSet/AdcHwUnit/AdcGroup',
    ),
    makeModuleObject('Pwm'),
    makeObject(
      'pwm-c0',
      'mod-pwm',
      '/Configuration/Pwm/PwmChannel_CoolingFan',
      'PwmChannel_CoolingFan',
      '/AUTOSAR/EcucDefs/Pwm/PwmChannelConfigSet/PwmChannel',
    ),
  ];

  const fields = [
    makeField(
      'sio-1',
      'ecum-gen',
      '/AUTOSAR/EcucDefs/EcuM/EcuMGeneral/EcuMMainFunctionPeriod',
      'float',
      '0.01',
    ),
    makeField(
      'sio-2',
      'ecum-wk',
      '/AUTOSAR/EcucDefs/EcuM/EcuMWakeupSource/EcuMWakeupSourceId',
      'integer',
      '5',
    ),
    makeField(
      'sio-3',
      'ecum-slp',
      '/AUTOSAR/EcucDefs/EcuM/EcuMSleepMode/EcuMSleepModeId',
      'integer',
      '0',
    ),
    makeField(
      'sio-4',
      'wdgm-se1',
      '/AUTOSAR/EcucDefs/WdgM/WdgMSupervisedEntity/WdgMSupervisedEntityId',
      'integer',
      '0',
    ),
    makeRefField(
      'sio-5',
      'wdgm-w0',
      '/AUTOSAR/EcucDefs/WdgM/WdgMWatchdog/WdgMWatchdogDeviceRef',
      'wdgif-dev0',
      '/Configuration/WdgIf/WdgIfDevice_0',
    ),
    makeField(
      'sio-6',
      'wdgif-dev0',
      '/AUTOSAR/EcucDefs/WdgIf/WdgIfDevice/WdgIfDeviceIndex',
      'integer',
      '0',
    ),
    makeRefField(
      'sio-7',
      'wdgif-dev0',
      '/AUTOSAR/EcucDefs/WdgIf/WdgIfDevice/WdgIfDriverRef',
      'wdg-gen',
      '/Configuration/Wdg/WdgGeneral',
    ),
    makeField(
      'sio-8',
      'wdg-gen',
      '/AUTOSAR/EcucDefs/Wdg/WdgGeneral/WdgInitialTimeout',
      'float',
      '0.2',
    ),
    makeField('sio-9', 'wdg-gen', '/AUTOSAR/EcucDefs/Wdg/WdgGeneral/WdgMaxTimeout', 'float', '1.0'),
    makeField(
      'sio-10',
      'wdg-pub',
      '/AUTOSAR/EcucDefs/Wdg/WdgPublishedInformation/WdgTriggerMode',
      'enumeration',
      'WDG_WINDOW',
    ),
    makeField(
      'sio-11',
      'gpt-ch0',
      '/AUTOSAR/EcucDefs/Gpt/GptChannelConfiguration/GptChannelId',
      'integer',
      '0',
    ),
    makeField(
      'sio-12',
      'gpt-ch0',
      '/AUTOSAR/EcucDefs/Gpt/GptChannelConfiguration/GptChannelMode',
      'enumeration',
      'GPT_CH_MODE_CONTINUOUS',
    ),
    makeField(
      'sio-13',
      'gpt-ch0',
      '/AUTOSAR/EcucDefs/Gpt/GptChannelConfiguration/GptChannelTickFrequency',
      'float',
      '1000000',
    ),
    makeField(
      'sio-14',
      'io-dig0',
      '/AUTOSAR/EcucDefs/IoHwAb/IoHwAbDigitalSignal/IoHwAbSignalId',
      'integer',
      '0',
    ),
    makeField(
      'sio-15',
      'io-dig0',
      '/AUTOSAR/EcucDefs/IoHwAb/IoHwAbDigitalSignal/IoHwAbDirection',
      'enumeration',
      'IOHWAB_INPUT',
    ),
    makeField(
      'sio-16',
      'io-dig0',
      '/AUTOSAR/EcucDefs/IoHwAb/IoHwAbDigitalSignal/IoHwAbRtePortName',
      'string',
      'BrakeSwitchPort',
    ),
    makeRefField(
      'sio-17',
      'io-dig0',
      '/AUTOSAR/EcucDefs/IoHwAb/IoHwAbDigitalSignal/IoHwAbDioChannelRef',
      'dio-c0',
      '/Configuration/Dio/PortA/Pin0_BrakeSw',
    ),
    makeField('sio-18', 'dio-c0', '/AUTOSAR/EcucDefs/Dio/DioChannel/DioChannelId', 'integer', '2'),
    makeField('sio-19', 'adc-g0', '/AUTOSAR/EcucDefs/Adc/AdcGroup/AdcGroupId', 'integer', '0'),
    makeField(
      'sio-20',
      'adc-g0',
      '/AUTOSAR/EcucDefs/Adc/AdcGroup/AdcGroupConversionMode',
      'enumeration',
      'ADC_CONV_MODE_ONESHOT',
    ),
    makeField('sio-21', 'pwm-c0', '/AUTOSAR/EcucDefs/Pwm/PwmChannel/PwmChannelId', 'integer', '0'),
    makeField(
      'sio-22',
      'pwm-c0',
      '/AUTOSAR/EcucDefs/Pwm/PwmChannel/PwmPeriodDefault',
      'float',
      '0.001',
    ),
  ];

  for (const bus of ['CanTrcv', 'LinTrcv']) {
    const channel = `${bus}Channel`;
    const id = `mod-${bus.toLowerCase()}`;
    const definition = `/AUTOSAR/EcucDefs/${bus}/${bus}ConfigSet/${channel}`;
    objects.push(
      makeModuleObject(bus),
      makeObject(
        channel,
        id,
        `/Configuration/${bus}/Powertrain`,
        `Powertrain${channel}`,
        definition,
      ),
    );
    fields.push(
      makeField(`${bus}-id`, channel, `${definition}/${bus}ChannelId`, 'integer', '0'),
      makeField(`${bus}-wake`, channel, `${definition}/${bus}WakeupByBusUsed`, 'boolean', 'false'),
    );
  }

  // Add 300+ nested ComSignal / DioChannel nodes when stressTreeCount > 0 so ProjectTree triggers Sticky Scroll
  if (stressTreeCount > 0) {
    objects.push(makeModuleObject('Com'));
    const cfgId = 'com-stress-cfg';
    objects.push(
      makeObject(
        cfgId,
        'mod-com',
        '/Configuration/Com/ComConfig',
        'ComConfig',
        '/AUTOSAR/EcucDefs/Com/ComConfig',
      ),
    );
    for (let i = 0; i < stressTreeCount; i += 1) {
      const idx = String(i + 1).padStart(3, '0');
      objects.push(
        makeObject(
          `stress-sig-${idx}`,
          cfgId,
          `/Configuration/Com/ComConfig/ComSignal_ChassisNode_${idx}`,
          `ComSignal_ChassisNode_${idx}`,
          '/AUTOSAR/EcucDefs/Com/ComConfig/ComSignal',
        ),
      );
    }
  }

  return makeProjection({ objects, fields });
}

/**
 * Builds a rich running TestbenchSessionSnapshot (and stateful handlers for CAN/UDS send in Script C).
 */
export function buildTestbenchSnapshot({ running = true } = {}) {
  const catalog = {
    profile: 'singlecore-ecu-v1',
    protocolVersion: 'v1.4',
    defaultStepMs: 10,
    persistenceEnabled: true,
    channels: [
      {
        controllerId: 0,
        name: 'PowertrainFdChannel',
        physicalChannel: '/Extract/PowertrainFdChannel',
        fdEnabled: true,
        nominalBitrate: 500000,
        dataBitrate: 2000000,
        brs: true,
      },
      {
        controllerId: 1,
        name: 'BodyComfortChannel',
        physicalChannel: '/Extract/BodyComfortChannel',
        fdEnabled: false,
        nominalBitrate: 500000,
        dataBitrate: null,
        brs: false,
      },
    ],
    frames: [
      {
        id: 'rx-chassis-100',
        name: 'ChassisTelemetryFdRx',
        framePath: '/Configuration/Com/Config/ChassisTelemetryFdRx',
        canIfPdu: '/Configuration/CanIf/Config/ChassisTelemetryFdRx',
        channelId: 0,
        channelName: 'PowertrainFdChannel',
        canId: 0x100,
        extended: false,
        fd: true,
        acceptsFd: true,
        dlc: 8,
        direction: 'rx',
        timeoutMs: 150,
        firstTimeoutMs: 300,
        signals: [
          {
            id: 'sig-speed',
            name: 'VehicleWheelSpeedFL',
            comSignalPath: '/Configuration/Com/Config/VehicleWheelSpeedFL',
            framePath: '/Configuration/Com/Config/ChassisTelemetryFdRx',
            startBit: 0,
            bitLength: 16,
            bigEndian: false,
            signed: false,
            nativeType: 'uint16',
            signalKind: 'integer',
            signalGroup: null,
            initialValue: 0,
            minValue: 0,
            maxValue: 65535,
          },
          {
            id: 'sig-brake',
            name: 'BrakeMasterPressureBar',
            comSignalPath: '/Configuration/Com/Config/BrakeMasterPressureBar',
            framePath: '/Configuration/Com/Config/ChassisTelemetryFdRx',
            startBit: 16,
            bitLength: 16,
            bigEndian: false,
            signed: false,
            nativeType: 'uint16',
            signalKind: 'integer',
            signalGroup: null,
            initialValue: 0,
            minValue: 0,
            maxValue: 2500,
          },
        ],
      },
      {
        id: 'tx-torque-110',
        name: 'PowertrainCommandFdTx',
        framePath: '/Configuration/Com/Config/PowertrainCommandFdTx',
        canIfPdu: '/Configuration/CanIf/Config/PowertrainCommandFdTx',
        channelId: 0,
        channelName: 'PowertrainFdChannel',
        canId: 0x110,
        extended: false,
        fd: true,
        acceptsFd: true,
        dlc: 8,
        direction: 'tx',
        timeoutMs: null,
        firstTimeoutMs: null,
        signals: [
          {
            id: 'sig-torque',
            name: 'MotorTorqueTargetNm',
            comSignalPath: '/Configuration/Com/Config/MotorTorqueTargetNm',
            framePath: '/Configuration/Com/Config/PowertrainCommandFdTx',
            startBit: 0,
            bitLength: 16,
            bigEndian: false,
            signed: true,
            nativeType: 'sint16',
            signalKind: 'integer',
            signalGroup: null,
            initialValue: 0,
            minValue: -500,
            maxValue: 500,
          },
        ],
      },
    ],
    diagnostic: {
      channelId: 0,
      channelName: 'PowertrainFdChannel',
      requestCanId: 0x7e0,
      requestExtended: false,
      requestFd: false,
      responseCanId: 0x7e8,
      responseExtended: false,
      responseFd: false,
      rxMaxDl: 8,
      txDl: 8,
      paddingByte: 0x55,
      p2Ms: 50,
      p2StarMs: 5000,
      s3Ms: 5000,
      nCrMs: 1000,
      bufferBytes: 256,
      dids: [
        {
          did: 0xf190,
          hex: '0xF190',
          name: 'DID_F190_VehicleIdentificationNumber',
          builtIn: false,
          readable: true,
          writable: true,
          byteLength: 17,
          readSessions: [1, 3],
          writeSessions: [3],
          writeSecurityLevels: [1],
        },
        {
          did: 0x2201,
          hex: '0x2201',
          name: 'DID_2201_BatteryPackStateOfCharge',
          builtIn: false,
          readable: true,
          writable: false,
          byteLength: 2,
          readSessions: [1, 3],
          writeSessions: [],
          writeSecurityLevels: [],
        },
      ],
      securityLevels: [
        {
          level: 1,
          seedSubfunction: 1,
          keySubfunction: 2,
          name: 'Level1_Calibration',
          seedSize: 4,
          keySize: 4,
          maxAttempts: 3,
          delayMs: 10000,
          bootDelayMs: 0,
          sessions: [3],
        },
      ],
      routines: [
        {
          routineId: 0x0201,
          hex: '0x0201',
          name: 'Routine_SelfTest',
          supportsStart: true,
          supportsStop: true,
          supportsResults: true,
          sessions: [3],
          securityLevels: [1],
          subfunctions: [
            { subfunction: 1, name: 'start', sessions: [3], securityLevels: [1] },
            { subfunction: 2, name: 'stop', sessions: [3], securityLevels: [1] },
            { subfunction: 3, name: 'requestResults', sessions: [3], securityLevels: [1] },
          ],
        },
      ],
      dem: {
        statusMask: 0x7f,
        snapshotSupported: true,
        events: [
          {
            eventId: 1,
            name: 'Event_PowertrainInverterOverTemperatureFault',
            dtc: 0x120001,
            dtcHex: '0x120001',
            immediate: false,
            agingThreshold: 40,
            freezeFrameRecords: [1],
            freezeFrameDids: [
              { did: 0x2201, hex: '0x2201', name: 'BatteryPackStateOfCharge', byteLength: 2 },
            ],
          },
        ],
      },
      persistenceEnabled: true,
      supportedServices: [0x10, 0x11, 0x14, 0x19, 0x22, 0x27, 0x28, 0x2e, 0x31, 0x3e, 0x85],
      plannedServices: [],
      communicationControl: {
        enabled: true,
        controlTypes: [0, 3],
        communicationTypes: [1, 3],
        subnets: [0],
        sessions: [3],
        securityLevels: [],
        subfunctionAccess: [
          { subfunction: 0, sessions: [3], securityLevels: [] },
          { subfunction: 3, sessions: [3], securityLevels: [] },
        ],
      },
      ecuReset: {
        enabled: true,
        resetTypes: [
          {
            resetType: 1,
            name: 'hardReset',
            responseTiming: 'before_reset',
            sessions: [1, 3],
            securityLevels: [],
          },
        ],
        sessions: [1, 3],
        securityLevels: [],
      },
      programmingSession: {
        enabled: true,
        bootType: 'simulated',
        responseTiming: 'before_reset',
        sessions: [3],
        securityLevels: [1],
      },
    },
    networkManagement: null,
    osTasks: [
      { name: 'Task_AppControl_10ms', priority: 10, periodMs: 10, alarmName: 'Alarm_10ms' },
      { name: 'Task_ComStack_5ms', priority: 20, periodMs: 5, alarmName: 'Alarm_5ms' },
    ],
    counterTickMs: 1,
    linChannels: [],
  };

  return {
    state: running ? 'running' : 'stopped',
    freshness: running ? 'fresh' : 'missing',
    staleReason: null,
    protocolVersion: 'v1.4',
    binaryPath: running ? '/workspace/ecu-projects/demo-body-ecu/out/build/virtual_ecu' : null,
    sourceDirectory: '/workspace/ecu-projects/demo-body-ecu/out/ecu',
    buildDirectory: '/workspace/ecu-projects/demo-body-ecu/out/build',
    epochMs: running ? 1240 : 0,
    activeSession: 1,
    s3RemainingMs: null,
    activeSecurityLevel: 0,
    securityAttemptCount: 0,
    securityDelayRemainingMs: 0,
    securityLevelStates: [
      { level: 1, failedAttempts: 0, cooldownRemainingMs: 0, latestSeedHex: null },
    ],
    dtcSettingEnabled: true,
    nvStoreActive: true,
    nvStoreLabel: 'nv_store.bin (64B)',
    allChannelsBusSleep: false,
    nvShutdownCommitted: false,
    catalog: running ? catalog : null,
    channelModes: { 0: 'STARTED', 1: 'STARTED' },
    nmChannels: [],
    linChannels: [],
    linDroppedEvents: 0,
    sessionId: running ? 'sim-session-001' : null,
    signals: running
      ? [
          {
            signalId: 'sig-speed',
            signalName: 'VehicleWheelSpeedFL',
            frameId: 'rx-chassis-100',
            frameName: 'ChassisTelemetryFdRx',
            channelId: 0,
            channelName: 'PowertrainFdChannel',
            direction: 'rx',
            rawValue: 1280,
            hexValue: '0x0500',
            nativeType: 'uint16',
            updatedEpochMs: 1100,
            displayValue: '80.0 km/h',
          },
          {
            signalId: 'sig-torque',
            signalName: 'MotorTorqueTargetNm',
            frameId: 'tx-torque-110',
            frameName: 'PowertrainCommandFdTx',
            channelId: 0,
            channelName: 'PowertrainFdChannel',
            direction: 'tx',
            rawValue: 145,
            hexValue: '0x0091',
            nativeType: 'sint16',
            updatedEpochMs: 1010,
            displayValue: '145 Nm',
          },
        ]
      : [],
    traces: running
      ? [
          {
            id: 1,
            epochMs: 1000,
            channelId: 0,
            channelName: 'PowertrainFdChannel',
            direction: 'Rx',
            canId: 0x100,
            extended: false,
            fd: true,
            dlc: 8,
            payloadHex: '00 05 64 00 00 00 00 00',
            frameId: 'rx-chassis-100',
            frameName: 'ChassisTelemetryFdRx',
            kind: 'can',
            isNm: false,
            summary: 'ChassisTelemetryFdRx',
            signals: [],
          },
          {
            id: 2,
            epochMs: 1010,
            channelId: 0,
            channelName: 'PowertrainFdChannel',
            direction: 'Tx',
            canId: 0x110,
            extended: false,
            fd: true,
            dlc: 8,
            payloadHex: '91 00 00 00 00 00 00 00',
            frameId: 'tx-torque-110',
            frameName: 'PowertrainCommandFdTx',
            kind: 'can',
            isNm: false,
            summary: 'PowertrainCommandFdTx',
            signals: [],
          },
          {
            id: 3,
            epochMs: 1100,
            channelId: 0,
            channelName: 'PowertrainFdChannel',
            direction: 'Rx',
            canId: 0x7e0,
            extended: false,
            fd: false,
            dlc: 3,
            payloadHex: '02 10 03',
            frameId: null,
            frameName: null,
            kind: 'uds_request',
            isNm: false,
            summary: 'DiagnosticSessionControl (0x03)',
            signals: [],
          },
          {
            id: 4,
            epochMs: 1110,
            channelId: 0,
            channelName: 'PowertrainFdChannel',
            direction: 'Tx',
            canId: 0x7e8,
            extended: false,
            fd: false,
            dlc: 6,
            payloadHex: '06 50 03 00 32 01 F4',
            frameId: null,
            frameName: null,
            kind: 'uds_positive',
            isNm: false,
            summary: 'Positive Response 0x50 03',
            signals: [],
          },
        ]
      : [],
    lastUds: running
      ? {
          epochMs: 1110,
          requestHex: '10 03',
          responseHex: '50 03 00 32 01 F4',
          status: 'positive',
          serviceId: 0x10,
          responseSid: 0x50,
          did: null,
          didHex: null,
          didDataHex: null,
          didDecodedU32: null,
          sessionId: 3,
          p2Ms: 50,
          p2StarMs: 5000,
          routineIdHex: null,
          routineSubfunction: null,
          nrc: null,
          summary: 'Extended Diagnostic Session active',
        }
      : null,
    rawLogTail: running
      ? ['[1000ms] Virtual ECU started (protocol v1.4)', '[1110ms] UDS 10 03 -> 50 03']
      : [],
    runtimeObservation: running
      ? {
          epochMs: 1240,
          tickCount: 1240,
          osTasks: [
            {
              name: 'Task_AppControl_10ms',
              priority: 10,
              kind: 'EXTENDED',
              periodMs: 10,
              entityCount: 2,
              estimatedCycles: 124,
              entities: ['FilterWheelSpeedRunnable', 'ComputeTorqueTargetRunnable'],
            },
            {
              name: 'Task_ComStack_5ms',
              priority: 20,
              kind: 'BASIC',
              periodMs: 5,
              entityCount: 1,
              estimatedCycles: 248,
              entities: ['Com_MainFunctionRx'],
            },
          ],
          rxTimeouts: [],
          mutedRxFrames: [],
          dtcSummary: {
            available: true,
            queriedEpochMs: 1200,
            confirmedCount: 1,
            pendingCount: 0,
            totalConfigured: 1,
            activeDtcs: [
              {
                dtcValue: 0x120001,
                dtcHex: '0x120001',
                eventId: 1,
                eventName: 'Event_PowertrainInverterOverTemperatureFault',
                statusMask: 0x09,
                confirmed: true,
                testFailed: true,
                snapshots: [],
              },
            ],
          },
        }
      : null,
    bridgeStatus: null,
    lastReplaySummary: null,
  };
}

/**
 * Stateful testbench CAN/UDS send handlers for E2E Script C.
 */
export function buildTestbenchHandlers() {
  return {
    virtual_ecu_send_can: ({ args, state, inputFp, reply }) => {
      const snap = state.testbenchSnapshot;
      if (snap) {
        const req = args.request || {};
        const nextId = (snap.traces.at(-1)?.id ?? 0) + 1;
        snap.epochMs += 20;
        const replyEpochMs = snap.epochMs + 10;
        const seqByte = ((nextId + 1) & 0xff).toString(16).toUpperCase().padStart(2, '0');
        const firstSigVal = Object.values(req.signalValues || {})[0];
        const sigByte =
          firstSigVal !== undefined && Number.isFinite(Number(firstSigVal))
            ? (Number(firstSigVal) & 0xff).toString(16).toUpperCase().padStart(2, '0')
            : '00';
        snap.traces.push(
          {
            id: nextId,
            epochMs: snap.epochMs,
            channelId: req.channelId ?? 0,
            channelName: 'PowertrainFdChannel',
            direction: 'Rx',
            canId: req.canId ?? 0x100,
            extended: Boolean(req.extended),
            fd: Boolean(req.fd),
            dlc: req.payload?.length ?? 8,
            payloadHex: Array.isArray(req.payload)
              ? req.payload.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')
              : 'AA BB CC DD 00 00 00 00',
            kind: 'can',
            isNm: false,
            frameId: 'rx-chassis-100',
            frameName: 'ChassisTelemetryFdRx',
            summary: 'Injected CAN Rx',
            signals: [],
          },
          {
            id: nextId + 1,
            epochMs: replyEpochMs,
            channelId: req.channelId ?? 0,
            channelName: 'PowertrainFdChannel',
            direction: 'Tx',
            canId: 0x110,
            extended: false,
            fd: true,
            dlc: 8,
            payloadHex: `C8 ${seqByte} ${sigByte} 00 00 00 00 00`,
            kind: 'can',
            isNm: false,
            frameId: 'tx-torque-110',
            frameName: 'PowertrainCommandFdTx',
            summary: 'PowertrainCommandFdTx (ECU Reply)',
            signals: [],
          },
        );
        snap.epochMs = replyEpochMs;
      }
      return reply(inputFp, {
        snapshot: state.testbenchSnapshot,
        rejectedReason: null,
      });
    },
    virtual_ecu_send_uds: ({ args, state, inputFp, reply }) => {
      const snap = state.testbenchSnapshot;
      if (snap) {
        const req = args.request || {};
        const parsedHexBytes =
          typeof req.requestHex === 'string'
            ? req.requestHex
                .trim()
                .split(/[\s,:-]+/)
                .filter(Boolean)
                .map((tok) => Number.parseInt(tok.replace(/^0x/i, ''), 16))
                .filter((n) => Number.isFinite(n) && n >= 0 && n <= 255)
            : [];
        const bytes =
          Array.isArray(req.payload) && req.payload.length > 0
            ? req.payload
            : parsedHexBytes.length > 0
              ? parsedHexBytes
              : [0x10, 0x03];
        const reqHex = bytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
        const sid = bytes[0] ?? 0x10;
        const posSid = (sid + 0x40).toString(16).toUpperCase().padStart(2, '0');
        const restHex = bytes
          .slice(1)
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join(' ');
        const respHex =
          sid === 0x10
            ? `${posSid} ${restHex || '01'} 00 32 01 F4`
            : sid === 0x22
              ? `${posSid} ${restHex} AA BB`
              : `${posSid}${restHex ? ` ${restHex}` : ''}`;
        const nextId = (snap.traces.at(-1)?.id ?? 0) + 1;
        snap.epochMs += 20;
        const respEpochMs = snap.epochMs + 5;
        if (sid === 0x10) snap.activeSession = bytes[1] ?? 3;
        snap.traces.push(
          {
            id: nextId,
            epochMs: snap.epochMs,
            channelId: 0,
            channelName: 'PowertrainFdChannel',
            direction: 'Rx',
            canId: 0x7e0,
            extended: false,
            fd: false,
            dlc: bytes.length,
            payloadHex: reqHex,
            kind: 'uds_request',
            isNm: false,
            frameId: null,
            frameName: null,
            summary: `UDS Request ${reqHex}`,
            signals: [],
          },
          {
            id: nextId + 1,
            epochMs: respEpochMs,
            channelId: 0,
            channelName: 'PowertrainFdChannel',
            direction: 'Tx',
            canId: 0x7e8,
            extended: false,
            fd: false,
            dlc: respHex.split(' ').length,
            payloadHex: respHex,
            kind: 'uds_positive',
            isNm: false,
            frameId: null,
            frameName: null,
            summary: `Positive Response ${posSid}`,
            signals: [],
          },
        );
        snap.lastUds = {
          requestHex: reqHex,
          responseHex: respHex,
          status: 'positive',
          nrc: null,
          summary: `Positive response (${respHex})`,
          epochMs: respEpochMs,
        };
        snap.epochMs = respEpochMs;
      }
      return reply(inputFp, {
        snapshot: state.testbenchSnapshot,
        rejectedReason: null,
      });
    },
  };
}

export function buildExternalSdkMissingHeadersProbe() {
  return {
    schema: 'autra-external-sdk-probe-v1',
    formatVersion: 1,
    sdkRoot:
      '/workspace/vendor-sdks/nxp-s32k144-autosar-r44-platform-sdk-v2.18.0-long-integration-path',
    readyForConfigOnlyBuild: false,
    scannedEntries: 1420,
    skippedSymlinks: 0,
    truncated: false,
    enabledModules: ['Os', 'Com', 'CanIf', 'Can', 'PduR', 'Dcm'],
    requiredHeaders: [
      {
        header: 'Std_Types.h',
        module: 'Common',
        required: true,
        found: true,
        relativePaths: ['include/Std_Types.h'],
      },
      {
        header: 'Platform_Types.h',
        module: 'Common',
        required: true,
        found: true,
        relativePaths: ['include/Platform_Types.h'],
      },
      {
        header: 'Compiler.h',
        module: 'Common',
        required: true,
        found: true,
        relativePaths: ['include/Compiler.h'],
      },
      {
        header: 'Can_43_FLEXCAN.h',
        module: 'Can',
        required: true,
        found: false,
        relativePaths: [],
      },
      { header: 'Mcu.h', module: 'Mcu', required: true, found: false, relativePaths: [] },
    ],
    optionalHeaders: [
      {
        header: 'Det.h',
        module: 'Det',
        required: false,
        found: true,
        relativePaths: ['include/Det.h'],
      },
    ],
    missingRequiredHeaders: ['Can_43_FLEXCAN.h', 'Mcu.h'],
    detectedAutosarRelease: '4.4',
    autosarReleaseDiagnostic: null,
    startupFiles: ['startup/startup_S32K144.S'],
    linkerScripts: ['linker/S32K144_64_flash.ld'],
    cmakeFiles: ['CMakeLists.txt'],
    discoveredIncludeDirs: ['include', 'mcal/Can/include'],
    toolchains: [
      {
        name: 'arm-none-eabi-gcc',
        role: 'arm-cross-compiler',
        found: true,
        path: '/opt/arm-gnu/bin/arm-none-eabi-gcc',
      },
    ],
    cmakeIntegrationSnippet: 'target_include_directories(app PRIVATE ${AUTRA_GENDATA_DIR})',
    boundaryNotice:
      'Autra exports Config-Only GenData; vendor MCAL drivers remain owned by the external SDK.',
  };
}

export function buildExternalSdkReleaseProbe({
  sdkRoot = '/workspace/汽车电子平台工程组/external-sdks/cortex-m4-autosar-classic-mcal-sdk-v2.18.0-mixed-release-integration-seam',
  detectedAutosarRelease = null,
  autosarReleaseDiagnostic = null,
  readyForConfigOnlyBuild = true,
  effectiveMinor = null,
} = {}) {
  const minorLine =
    effectiveMinor === 4 || effectiveMinor === 7
      ? `set(AUTRA_EXTERNAL_MCAL_AR_MINOR "${effectiveMinor}" CACHE STRING "" FORCE)\n`
      : '';
  return {
    schema: 'autra-external-sdk-probe-v1',
    formatVersion: 1,
    sdkRoot,
    readyForConfigOnlyBuild,
    scannedEntries: 1284,
    skippedSymlinks: 0,
    truncated: false,
    enabledModules: ['Platform', 'Os', 'Can', 'CanIf', 'PduR', 'Com', 'Fls', 'Dcm'],
    requiredHeaders: [
      {
        header: 'Platform_Types.h',
        module: 'Platform',
        required: true,
        found: true,
        relativePaths: ['platform/include/Platform_Types.h'],
      },
      {
        header: 'Compiler.h',
        module: 'Platform',
        required: true,
        found: true,
        relativePaths: ['platform/include/Compiler.h'],
      },
      {
        header: 'Can.h',
        module: 'Can',
        required: true,
        found: true,
        relativePaths: ['mcal/Can/include/Can.h'],
      },
      {
        header: 'Fls.h',
        module: 'Fls',
        required: true,
        found: true,
        relativePaths: ['mcal/Fls/include/Fls.h'],
      },
    ],
    optionalHeaders: [
      {
        header: 'Std_Types.h',
        module: 'Platform',
        required: false,
        found: true,
        relativePaths: ['platform/include/Std_Types.h'],
      },
      {
        header: 'ComStack_Types.h',
        module: 'Platform',
        required: false,
        found: true,
        relativePaths: ['platform/include/ComStack_Types.h'],
      },
      {
        header: 'Os.h',
        module: 'Os',
        required: false,
        found: true,
        relativePaths: ['os/include/Os.h'],
      },
      {
        header: 'Can_GeneralTypes.h',
        module: 'Can',
        required: false,
        found: true,
        relativePaths: ['mcal/Can/include/Can_GeneralTypes.h'],
      },
    ],
    missingRequiredHeaders: [],
    detectedAutosarRelease,
    autosarReleaseDiagnostic,
    startupFiles: ['startup/startup_cortex_m4_vectors.s'],
    linkerScripts: ['linker/cortex_m4_512k_flash.ld'],
    cmakeFiles: ['cmake/external_mcal_sdk.cmake'],
    discoveredIncludeDirs: [
      'platform/include',
      'os/include',
      'mcal/Can/include',
      'mcal/Fls/include',
    ],
    toolchains: [
      { name: 'cmake', role: 'build-system', found: true, path: '/usr/bin/cmake' },
      { name: 'cc', role: 'host-c-compiler', found: true, path: '/usr/bin/gcc' },
      {
        name: 'arm-none-eabi-gcc',
        role: 'arm-cross-compiler',
        found: true,
        path: '/opt/arm-gnu/bin/arm-none-eabi-gcc',
      },
    ],
    cmakeIntegrationSnippet:
      `# Autra Config-Only GenData + External Vendor SDK CMake seam\n` +
      `set(AUTRA_EXTERNAL_SDK_DIR "${sdkRoot}")\n` +
      `set(AUTRA_EXTERNAL_SDK_INCLUDE_DIRS\n` +
      `  "\${AUTRA_EXTERNAL_SDK_DIR}/platform/include"\n` +
      `  "\${AUTRA_EXTERNAL_SDK_DIR}/mcal/Can/include"\n` +
      `)\n` +
      minorLine +
      `include("\${CMAKE_CURRENT_LIST_DIR}/gendata/autra_gendata.cmake")\n` +
      `target_link_libraries(my_ecu_firmware PRIVATE autra_gendata)\n`,
    boundaryNotice:
      'Software seam probe only: verifies local SDK directory layout, standard MCAL/platform header contracts, and Config-Only CMake compilation.',
  };
}

export function buildDbcDeltaModalData() {
  const dbcChannels = [
    {
      channelName: 'PowertrainFdChannel',
      clusterShortName: 'PowertrainFdChannel',
      clusterPath: '/Extract/PowertrainFdChannel',
      nominalBitrate: 500000,
      fdEnabled: true,
      frameCount: 14,
      signalCount: 92,
      defaultEcuNode: 'ChassisDomainEcu',
    },
    {
      channelName: 'BodyComfortChannel',
      clusterShortName: 'BodyComfortChannel',
      clusterPath: '/Extract/BodyComfortChannel',
      nominalBitrate: 500000,
      fdEnabled: false,
      frameCount: 8,
      signalCount: 36,
      defaultEcuNode: 'ChassisDomainEcu',
    },
  ];
  const dbcDeltaPreview = {
    revision: 'delta-rev-1',
    targetChannel: 'PowertrainFdChannel',
    clusterShortName: 'PowertrainFdChannel',
    clusterPath: '/Extract/PowertrainFdChannel',
    dbcPath: '/workspace/ecu-projects/dbc/powertrain_canfd_v2_4_release.dbc',
    ecuNode: 'ChassisDomainEcu',
    availableEcuNodes: ['ChassisDomainEcu', 'MotorInverterEcu', 'BatteryBmsEcu'],
    dbcFileName: 'powertrain_canfd_v2_4_release.dbc',
    detectedEncoding: 'utf-8',
    stats: {
      addedMessages: 2,
      modifiedMessages: 3,
      removedMessages: 1,
      addedSignals: 7,
      modifiedSignals: 4,
      removedSignals: 2,
      unchangedMessages: 9,
      unchangedSignals: 79,
    },
    hasChanges: true,
    canApply: true,
    messages: [
      {
        kind: 'modified',
        name: 'ChassisTelemetryFdRx',
        previousName: null,
        canId: 0x100,
        extended: false,
        fd: true,
        dlc: 64,
        direction: 'rx',
        fields: [{ field: 'dlc', before: '16', after: '64' }],
        signals: [
          {
            kind: 'modified',
            name: 'VehicleWheelSpeedFL',
            previousName: null,
            direction: 'rx',
            startBit: 0,
            bitLength: 16,
            fields: [{ field: 'factor', before: '0.1', after: '0.0625' }],
          },
          {
            kind: 'added',
            name: 'WheelSpeedQualityFlag',
            previousName: null,
            direction: 'rx',
            startBit: 64,
            bitLength: 2,
            fields: [],
          },
        ],
      },
      {
        kind: 'added',
        name: 'ThermalValveControlFdTx',
        previousName: null,
        canId: 0x145,
        extended: false,
        fd: true,
        dlc: 32,
        direction: 'tx',
        fields: [],
        signals: [
          {
            kind: 'added',
            name: 'ValveTargetOpeningPct',
            previousName: null,
            direction: 'tx',
            startBit: 0,
            bitLength: 8,
            fields: [],
          },
        ],
      },
      {
        kind: 'removed',
        name: 'LegacyCalibrationFrame',
        previousName: null,
        canId: 0x510,
        extended: false,
        fd: false,
        dlc: 8,
        direction: 'rx',
        fields: [],
        signals: [],
      },
    ],
    referenceImpacts: [
      {
        category: 'gatewayRoute',
        targetName: 'VehicleWheelSpeedFL',
        targetPath: '/Configuration/Com/Config/VehicleWheelSpeedFL',
        referencingPath: '/Configuration/Com/ComGwMappings/GwMap_WheelSpeedToTorque',
        referencingFile: 'config/Com.arxml',
        blocking: false,
        reason: 'Signal factor updated from 0.1 to 0.0625; review scaling in gateway mapping.',
      },
    ],
    conflicts: [],
    unsupportedItems: [],
    preserved: {
      otherChannels: ['BodyComfortChannel'],
      preservedModules: ['Dcm', 'Dem', 'Os', 'Rte'],
      diagnosticFrames: ['UdsPhysReq (0x7DF)', 'UdsPhysResp (0x7E8)'],
    },
    files: makeSavePreview().files,
  };
  return { dbcChannels, dbcDeltaPreview };
}

/**
 * Exports fixture specs for Views 5-8 (10 core states) + 3 heavy modal sub-states.
 */
export function buildAdvancedViewAndModalFixtures() {
  const makeAutoOpenSession = (overrides = {}) => ({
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
  });

  const buildBodyHostVerifyNotApplicableInspection = () =>
    makeIntegrationInspection({
      hostVerification: {
        applicable: false,
        summary: {
          key: 'backend.integration.handoff.applicability_not_applicable',
          params: {},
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
          {
            code: 'single_periodic_runnable',
            satisfied: true,
            message: {
              key: 'backend.integration.handoff.prereq_single_periodic_ok',
              params: { period: 10 },
            },
          },
          {
            code: 'single_four_byte_rx_signal',
            satisfied: false,
            message: {
              key: 'backend.integration.handoff.prereq_rx_signal_missing',
              params: { count: 2 },
            },
          },
          {
            code: 'single_four_byte_tx_signal',
            satisfied: false,
            message: {
              key: 'backend.integration.handoff.prereq_tx_signal_endian_mismatch',
              params: {},
            },
          },
          {
            code: 'single_four_byte_application_did',
            satisfied: true,
            message: {
              key: 'backend.integration.handoff.prereq_did_ok',
              params: { did: '2201' },
            },
          },
          {
            code: 'no_additional_uds_services',
            satisfied: false,
            message: {
              key: 'backend.integration.handoff.prereq_no_extra_uds_missing',
              params: { count: 4 },
            },
          },
        ],
      },
    });

  const buildModeSwitchRemovalPreviewFixture = () => {
    const detSource = [
      '/* AUTOSAR R24-11 Managed Runtime — Det.c (Standalone Virtual ECU only) */',
      '#include "Det.h"',
      '#include "SchM_Det.h"',
      '',
      'static uint32 Det_ErrorCount = 0u;',
      'static uint16 Det_LastModuleId = 0u;',
      'static uint8 Det_LastErrorId = 0u;',
      '',
      'void Det_Init(const Det_ConfigType* ConfigPtr) {',
      '    (void)ConfigPtr;',
      '    Det_ErrorCount = 0u;',
      '    Det_LastModuleId = 0u;',
      '    Det_LastErrorId = 0u;',
      '}',
      '',
      'Std_ReturnType Det_ReportError(',
      '    uint16 ModuleId,',
      '    uint8 InstanceId,',
      '    uint8 ApiId,',
      '    uint8 ErrorId',
      ') {',
      '    (void)InstanceId;',
      '    (void)ApiId;',
      '    SchM_Enter_Det_DET_EXCLUSIVE_AREA_0();',
      '    Det_LastModuleId = ModuleId;',
      '    Det_LastErrorId = ErrorId;',
      '    Det_ErrorCount += 1u;',
      '    SchM_Exit_Det_DET_EXCLUSIVE_AREA_0();',
      '    return E_OK;',
      '}',
      '',
    ].join('\n');

    const appBodySource = [
      '/* User-owned application callback — preserved untouched across delivery modes */',
      '#include "Rte_BodyControlApp.h"',
      '',
      'void BodyControlApp_Main10ms(void) {',
      '    uint8 doorState = 0u;',
      '    (void)Rte_Read_BodyControlApp_DoorLockState_Value(&doorState);',
      '    (void)Rte_Write_BodyControlApp_HeadLampOn_Value(doorState > 0u ? 1u : 0u);',
      '}',
      '',
    ].join('\n');

    const appDiagSource = [
      '/* User-owned diagnostic DID callback — preserved untouched */',
      '#include "Rte_BodyControlApp.h"',
      '',
      'Std_ReturnType BodyControlApp_Did2201_Read(uint8* data) {',
      '    data[0] = 0x5Au;',
      '    data[1] = 0xA5u;',
      '    return E_OK;',
      '}',
      '',
    ].join('\n');

    const cmakeBefore = [
      'cmake_minimum_required(VERSION 3.24)',
      'project(BodyControlEcu C)',
      'add_executable(autra_virtual_ecu',
      '  integration/ecu_host_batch.c',
      '  bsw/diag/Det/src/Det.c',
      '  generated/src/Com_PBcfg.c',
      '  generated/src/Dcm_PBcfg.c',
      '  app/App_BodyControl.c',
      ')',
      '',
    ].join('\n');
    const cmakeAfter = [
      'cmake_minimum_required(VERSION 3.24)',
      'project(BodyControlEcu_GenData C)',
      'add_library(autra_gendata STATIC',
      '  generated/src/Com_PBcfg.c',
      '  generated/src/Dcm_PBcfg.c',
      '  generated/src/Rte.c',
      ')',
      'target_include_directories(autra_gendata PUBLIC generated/include)',
      '',
    ].join('\n');

    const files = [
      // 4 Added (new)
      {
        path: 'meta/gendata-manifest.json',
        owner: 'generated',
        producerId: 'delivery-manifest',
        status: 'new',
        before: null,
        after:
          '{\n  "deliveryMode": "config-only",\n  "release": "R24-11",\n  "fileCount": 113\n}\n',
      },
      {
        path: 'generated/include/Com_MemMap.h',
        owner: 'generated',
        producerId: 'memmap-emitter',
        status: 'new',
        before: null,
        after: '/* AUTOSAR MemMap — Com */\n#undef COM_START_SEC_CONFIG_DATA_UNSPECIFIED\n',
      },
      {
        path: 'generated/include/Dcm_MemMap.h',
        owner: 'generated',
        producerId: 'memmap-emitter',
        status: 'new',
        before: null,
        after: '/* AUTOSAR MemMap — Dcm */\n#undef DCM_START_SEC_CONFIG_DATA_UNSPECIFIED\n',
      },
      {
        path: 'generated/include/Os_MemMap.h',
        owner: 'generated',
        producerId: 'memmap-emitter',
        status: 'new',
        before: null,
        after: '/* AUTOSAR MemMap — Os */\n#undef OS_START_SEC_CODE\n',
      },
      // 6 Modified (changed)
      {
        path: 'CMakeLists.txt',
        owner: 'generated',
        producerId: 'cmake-emitter',
        status: 'changed',
        before: cmakeBefore,
        after: cmakeAfter,
      },
      {
        path: 'generated/src/Com_PBcfg.c',
        owner: 'generated',
        producerId: 'com-emitter',
        status: 'changed',
        before: '/* Standalone Com_PBcfg.c */\n#include "Com.h"\nconst uint16 Com_Mode = 1u;\n',
        after: '/* Config-Only Com_PBcfg.c */\n#include "Com.h"\nconst uint16 Com_Mode = 2u;\n',
      },
      {
        path: 'generated/src/Dcm_PBcfg.c',
        owner: 'generated',
        producerId: 'dcm-emitter',
        status: 'changed',
        before: '/* Standalone Dcm_PBcfg.c */\nconst uint16 Dcm_Mode = 1u;\n',
        after: '/* Config-Only Dcm_PBcfg.c */\nconst uint16 Dcm_Mode = 2u;\n',
      },
      {
        path: 'generated/src/Rte.c',
        owner: 'generated',
        producerId: 'rte-emitter',
        status: 'changed',
        before: '/* Standalone Rte.c */\n#include "ecu_host_rtos.h"\nvoid Rte_Start(void) {}\n',
        after: '/* Config-Only Rte.c */\n#include "Os.h"\nvoid Rte_Start(void) {}\n',
      },
      {
        path: 'generated/include/Rte_Type.h',
        owner: 'generated',
        producerId: 'rte-emitter',
        status: 'changed',
        before: '#define RTE_DELIVERY_STANDALONE 1u\n',
        after: '#define RTE_DELIVERY_CONFIG_ONLY 1u\n',
      },
      {
        path: 'generated/include/Os_Cfg.h',
        owner: 'generated',
        producerId: 'os-emitter',
        status: 'changed',
        before: '#define OS_HOST_SIM_ENABLED 1u\n',
        after: '#define OS_HOST_SIM_ENABLED 0u\n',
      },
      // 3 Preserved files: 2 user-owned app/ files + existing create-only .gitignore
      {
        path: 'app/App_BodyControl.c',
        owner: 'user-application',
        producerId: 'user-application',
        status: 'preserved',
        before: null,
        after: null,
      },
      {
        path: 'app/App_Diagnostics.c',
        owner: 'user-application',
        producerId: 'user-application',
        status: 'preserved',
        before: null,
        after: null,
      },
      {
        path: '.gitignore',
        owner: 'generated',
        producerId: 'autosar-generator',
        status: 'preserved',
        before: null,
        after: null,
      },
    ];

    // 100 Unchanged config files (total resulting managed+preserved = 4+6+100+3 = 113)
    for (let i = 1; i <= 100; i += 1) {
      const idx = String(i).padStart(3, '0');
      const dir =
        i <= 60
          ? 'generated/include'
          : i <= 85
            ? 'generated/src'
            : i <= 95
              ? 'descriptions'
              : 'templates';
      const ext = i <= 60 ? 'h' : i <= 85 ? 'c' : i <= 95 ? 'arxml' : 'c';
      const text = `/* Unchanged config unit ${idx} */\n`;
      files.push({
        path: `${dir}/Unit_${idx}.${ext}`,
        owner: 'generated',
        producerId: 'gendata-emitter',
        status: 'unchanged',
        before: text,
        after: text,
      });
    }

    // 227 Removed managed runtime files across bsw/, os/, kernel/, integration/, mcal/, common/, root
    const removedEntries = [
      'bsw/diag/Det/src/Det.c',
      'bsw/com/Com/src/Com.c',
      'bsw/com/CanIf/src/CanIf.c',
      'bsw/diag/Dcm/src/Dcm.c',
      'bsw/diag/Dem/src/Dem.c',
      'bsw/services/BswM/src/BswM.c',
    ];
    for (let i = 1; i <= 110; i += 1) {
      removedEntries.push(`bsw/runtime/BswUnit_${String(i).padStart(3, '0')}.c`);
    }
    for (let i = 1; i <= 32; i += 1) {
      removedEntries.push(`os/src/Os_Core_${String(i).padStart(2, '0')}.c`);
    }
    for (let i = 1; i <= 36; i += 1) {
      removedEntries.push(`kernel/FreeRTOS/src/Kernel_${String(i).padStart(2, '0')}.c`);
    }
    for (let i = 1; i <= 24; i += 1) {
      removedEntries.push(`integration/host/HostGlue_${String(i).padStart(2, '0')}.c`);
    }
    for (let i = 1; i <= 12; i += 1) {
      removedEntries.push(`mcal/sim/McalSim_${String(i).padStart(2, '0')}.c`);
    }
    for (let i = 1; i <= 5; i += 1) {
      removedEntries.push(`common/include/Common_${String(i).padStart(2, '0')}.h`);
    }
    removedEntries.push('target.json', 'LICENSE');

    for (const relPath of removedEntries) {
      files.push({
        path: relPath,
        owner: relPath === 'target.json' ? 'target' : 'product',
        producerId: relPath === 'target.json' ? 'linux-x64-controlled-v1' : 'autosar-product',
        status: 'removed',
        before: null,
        after: null,
      });
    }

    const generationPreview = {
      outputDirectory: '/workspace/ecu-projects/demo-body-ecu/out/ecu',
      revision: 'rev-mode-switch-227',
      target: 'linux-x64-controlled-v1',
      deliveryMode: 'config-only',
      files,
    };

    const gitignoreSource = 'build/\ncmake-build-*/\n';
    const generationPreviewFiles = {
      'bsw/diag/Det/src/Det.c': {
        path: 'bsw/diag/Det/src/Det.c',
        status: 'text',
        byteSize: detSource.length,
        content: detSource,
      },
      'app/App_BodyControl.c': {
        path: 'app/App_BodyControl.c',
        status: 'text',
        byteSize: appBodySource.length,
        content: appBodySource,
      },
      'app/App_Diagnostics.c': {
        path: 'app/App_Diagnostics.c',
        status: 'text',
        byteSize: appDiagSource.length,
        content: appDiagSource,
      },
      '.gitignore': {
        path: '.gitignore',
        status: 'text',
        byteSize: gitignoreSource.length,
        content: gitignoreSource,
      },
    };

    return { generationPreview, generationPreviewFiles };
  };

  const diagProjection = buildDiagnosticsStressProjection();
  const sysIoNormalProjection = buildSystemIoProjection({ stressTreeCount: 0 });
  const sysIoStressTreeProjection = buildSystemIoProjection({ stressTreeCount: 310 });
  const runningTbSnapshot = buildTestbenchSnapshot({ running: true });
  const blockedTbSnapshot = buildTestbenchSnapshot({ running: false });
  const multiSwcAssembly = buildMultiSwcAssemblyProjection({ readOnly: false });
  const { dbcChannels, dbcDeltaPreview } = buildDbcDeltaModalData();

  return [
    // ============================================================
    // View 5: DiagnosticsView (诊断与 DID) — 4 states
    // ============================================================
    {
      id: 'diagnostics/empty',
      view: 'diagnostics',
      state: 'empty',
      kind: 'view',
      title: 'Diagnostics · Empty State',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'EmptyDiagEcu' }),
          projection: makeProjection({ objects: [makeModuleObject('Os')] }),
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(2).click();
        await page.waitForSelector('[data-testid="diagnostics-view"]');
      },
    },
    {
      id: 'diagnostics/stress-full',
      view: 'diagnostics',
      state: 'stress-full',
      kind: 'view',
      title: 'Diagnostics · DID + Security + Dem + NvM + ODX-D Exportable',
      flagship: false,
      en1080: true,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'DiagFullStackEcu' }),
          projection: diagProjection,
          handlers: buildDiagnosticsHandlers(),
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(2).click();
        await page.waitForSelector('[data-testid="diag-panel-did"]');
      },
    },
    {
      id: 'diagnostics/stress-dem',
      view: 'diagnostics',
      state: 'stress-dem',
      kind: 'view',
      title: 'Diagnostics · Dem Freeze-Frame & Aging Tab',
      flagship: false,
      en1080: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'DiagFullStackEcu' }),
          projection: diagProjection,
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(2).click();
        await page.waitForSelector('[data-testid="diag-tab-dem"]');
        await page.locator('[data-testid="diag-tab-dem"]').click();
        await page.waitForTimeout(60);
      },
    },
    {
      id: 'diagnostics/stress-nvm',
      view: 'diagnostics',
      state: 'stress-nvm',
      kind: 'view',
      title: 'Diagnostics · NvM Multi-Long-Name Blocks Tab',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'DiagFullStackEcu' }),
          projection: diagProjection,
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(2).click();
        await page.waitForSelector('[data-testid="diag-tab-nvm"]');
        await page.locator('[data-testid="diag-tab-nvm"]').click();
        await page.waitForTimeout(60);
      },
    },
    {
      id: 'diagnostics/did-testbench-link',
      view: 'diagnostics',
      state: 'did-testbench-link',
      kind: 'view',
      title: 'Diagnostics · DID Detail with Read-in-Testbench CTA',
      flagship: false,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'DiagFullStackEcu' }),
          projection: diagProjection,
          testbenchSnapshot: runningTbSnapshot,
          handlers: buildDiagnosticsHandlers(),
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(2).click();
        await page.waitForSelector('[data-testid="diag-panel-did"]');
        await page.waitForSelector('[data-testid="diag-did-read-testbench"]');
      },
    },

    // ============================================================
    // View 6: SystemIo / Tree (系统与 I/O) — 2 states
    // ============================================================
    {
      id: 'system-io/normal',
      view: 'system-io',
      state: 'normal',
      kind: 'view',
      title: 'System & I/O · EcuM/WdgM/Gpt/IoHwAb/Dio/Adc/Pwm Overview',
      flagship: false,
      en1080: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'SystemIoMcalEcu' }),
          projection: sysIoNormalProjection,
        }),
      navigate: async (page) => {
        // Click EcuM card on ArchitectureCanvas to open SystemIoOverviewView naturally
        const ecumCard = page.locator('.mod-card[data-mod="EcuM"]').first();
        await ecumCard.waitFor({ state: 'visible', timeout: 8000 });
        await ecumCard.click();
        await page.waitForSelector('[data-testid="sysio-group-system-watchdog"]');
      },
    },
    {
      id: 'system-io/stress-tree',
      view: 'system-io',
      state: 'stress-tree',
      kind: 'view',
      title: 'System & I/O + Project Tree · 310+ Nodes Sticky Scroll & Filter',
      flagship: false,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'LargeTreeStickyEcu' }),
          projection: sysIoStressTreeProjection,
        }),
      navigate: async (page) => {
        // Open SystemIo view via EcuM card, then drive real ProjectTree filter + .tree-content scroll
        const ecumCard = page.locator('.mod-card[data-mod="EcuM"]').first();
        await ecumCard.waitFor({ state: 'visible', timeout: 8000 });
        await ecumCard.click();
        await page.waitForSelector('[data-testid="sysio-group-system-watchdog"]', {
          timeout: 8000,
        });

        const projectTree = page.locator('.project-tree');
        await projectTree.waitFor({ state: 'visible', timeout: 8000 });

        // Filter 310+ ComSignal nodes so tree filtering and ancestor auto-expansion are genuinely active
        const filterInput = projectTree.locator('.search-field input').first();
        await filterInput.waitFor({ state: 'visible', timeout: 5000 });
        await filterInput.fill('ComSignal_ChassisNode_');
        await page.waitForSelector('.project-tree [data-tree-key="stress-sig-001"]', {
          timeout: 5000,
        });

        // Scroll real .tree-content viewport so Sticky Scroll ancestor headers activate
        const scroller = projectTree.locator('.tree-content').first();
        await scroller.waitFor({ state: 'visible', timeout: 5000 });
        const scrollInfo = await scroller.evaluate((el) => {
          el.scrollTop = 900;
          el.dispatchEvent(new Event('scroll'));
          return {
            scrollTop: el.scrollTop,
            scrollHeight: el.scrollHeight,
            clientHeight: el.clientHeight,
          };
        });
        if (scrollInfo.scrollTop <= 0) {
          throw new Error(
            `Expected ProjectTree .tree-content to scroll past 0, got ${JSON.stringify(scrollInfo)}`,
          );
        }

        const stickyHeaders = page.locator('[data-testid="tree-sticky-headers"]');
        await stickyHeaders.waitFor({ state: 'visible', timeout: 5000 });
        const stickyCount = await stickyHeaders
          .locator('[data-testid^="tree-sticky-row-"]')
          .count();
        if (stickyCount < 1) {
          throw new Error(`Expected >= 1 active ProjectTree sticky row, found ${stickyCount}`);
        }
      },
    },

    // ============================================================
    // View 7: IntegrationDelivery (源码交付) — 2 states
    // ============================================================
    {
      id: 'delivery/standalone',
      view: 'delivery',
      state: 'standalone',
      kind: 'view',
      title: 'Delivery · Standalone Virtual ECU Mode',
      flagship: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'standalone-virtual-ecu',
          },
          ...buildCanFdStressScenario({ withOverlap: false }),
          generationPreview: makeGenerationPreview({ deliveryMode: 'standalone-virtual-ecu' }),
        }),
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="ecu-delivery"]');
      },
    },
    {
      id: 'delivery/config-only-sdk',
      view: 'delivery',
      state: 'config-only-sdk',
      kind: 'view',
      title: 'Delivery · Config-Only + External SDK Missing Headers Alarm + Long Path',
      flagship: false,
      en1080: true,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'config-only',
            projectPaths: {
              projectRoot:
                '/workspace/汽车电子平台项目组/NXP_S32K144_CortexM4_外置SDK_ConfigOnly_长路径验证工程',
              ecuOutputDirectory:
                '/workspace/汽车电子平台项目组/NXP_S32K144_CortexM4_外置SDK_ConfigOnly_长路径验证工程/out/config-only-gendata',
              buildDirectory:
                '/workspace/汽车电子平台项目组/NXP_S32K144_CortexM4_外置SDK_ConfigOnly_长路径验证工程/out/build',
              dbcExportDirectory:
                '/workspace/汽车电子平台项目组/NXP_S32K144_CortexM4_外置SDK_ConfigOnly_长路径验证工程/out/dbc',
              externalSdkDirectory:
                '/workspace/vendor-sdks/nxp-s32k144-autosar-r44-platform-sdk-v2.18.0-long-integration-path',
              ecuOutputIsDefault: false,
              buildIsDefault: true,
              dbcExportIsDefault: true,
            },
          },
          ...buildCanFdStressScenario({ withOverlap: false }),
          externalSdkProbe: buildExternalSdkMissingHeadersProbe(),
        }),
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="external-sdk-probe-btn"]');
        await page.locator('[data-testid="external-sdk-probe-btn"]').click();
        await page.waitForSelector('[data-testid="external-sdk-missing-list"]');
        await page.evaluate(() => {
          const seam = document.querySelector('[data-testid="delivery-external-sdk-seam"]');
          if (seam) seam.scrollIntoView({ block: 'start', behavior: 'instant' });
        });
      },
    },
    {
      id: 'delivery/external-sdk-release-diagnostic',
      view: 'delivery',
      state: 'external-sdk-release-diagnostic',
      kind: 'view',
      title: 'Delivery · External SDK Release Diagnostic Blocking (Headers Complete + Conflict)',
      flagship: false,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'config-only',
            projectPaths: {
              projectRoot:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程',
              ecuOutputDirectory:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程/out/config-only-gendata',
              buildDirectory:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程/out/build',
              dbcExportDirectory:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程/out/dbc',
              externalSdkDirectory:
                '/workspace/汽车电子平台工程组/external-sdks/cortex-m4-autosar-classic-mcal-sdk-v2.18.0-mixed-release-integration-seam',
              ecuOutputIsDefault: false,
              buildIsDefault: true,
              dbcExportIsDefault: true,
            },
          },
          ...buildCanFdStressScenario({ withOverlap: false }),
          externalSdkProbe: buildExternalSdkReleaseProbe({
            detectedAutosarRelease: null,
            autosarReleaseDiagnostic:
              'Conflicting external SDK AUTOSAR releases detected: 4.4 (platform/include/Platform_Types.h); 4.7 (mcal/Can/include/Can.h). Align external SDK headers to a single supported release: 4.4 (R4.4), 4.7 (R21-11), or 4.10 (R24-11).',
            readyForConfigOnlyBuild: false,
            effectiveMinor: null,
          }),
        }),
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="external-sdk-probe-btn"]');
        await page.locator('[data-testid="external-sdk-probe-btn"]').click();
        await page.waitForSelector('[data-testid="external-sdk-release-diagnostic"]');
        await page.evaluate(() => {
          const seam = document.querySelector('[data-testid="delivery-external-sdk-seam"]');
          if (seam) seam.scrollIntoView({ block: 'start', behavior: 'instant' });
        });
      },
    },
    {
      id: 'delivery/external-sdk-release-override',
      view: 'delivery',
      state: 'external-sdk-release-override',
      kind: 'view',
      title: 'Delivery · External SDK Explicit R21-11 (4.7) Override Unblocking Diagnostic',
      flagship: false,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'config-only',
            projectPaths: {
              projectRoot:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程',
              ecuOutputDirectory:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程/out/config-only-gendata',
              buildDirectory:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程/out/build',
              dbcExportDirectory:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程/out/dbc',
              externalSdkDirectory:
                '/workspace/汽车电子平台工程组/external-sdks/cortex-m4-autosar-classic-mcal-sdk-v2.18.0-mixed-release-integration-seam',
              ecuOutputIsDefault: false,
              buildIsDefault: true,
              dbcExportIsDefault: true,
            },
          },
          ...buildCanFdStressScenario({ withOverlap: false }),
          externalSdkProbe: buildExternalSdkReleaseProbe({
            detectedAutosarRelease: null,
            autosarReleaseDiagnostic:
              'Conflicting external SDK AUTOSAR releases detected: 4.4 (platform/include/Platform_Types.h); 4.7 (mcal/Can/include/Can.h). Align external SDK headers to a single supported release: 4.4 (R4.4), 4.7 (R21-11), or 4.10 (R24-11).',
            readyForConfigOnlyBuild: false,
            effectiveMinor: null,
          }),
        }),
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="external-sdk-probe-btn"]');
        await page.locator('[data-testid="external-sdk-probe-btn"]').click();
        await page.waitForSelector('[data-testid="external-sdk-release-diagnostic"]');
        await page.locator('[data-select-name="externalMcalArMinor"]').click();
        await page.locator('[data-select-option-value="7"]').click();
        await page.waitForSelector(
          '[data-testid="external-sdk-status-badge"][data-sdk-status="probe-passed"]',
        );
        await page.waitForSelector('[data-testid="external-sdk-release-badge"]');
        await page.evaluate(() => {
          const seam = document.querySelector('[data-testid="delivery-external-sdk-seam"]');
          if (seam) seam.scrollIntoView({ block: 'start', behavior: 'instant' });
        });
      },
    },
    {
      id: 'delivery/external-sdk-release-ready',
      view: 'delivery',
      state: 'external-sdk-release-ready',
      kind: 'view',
      title: 'Delivery · External SDK Auto-Detected R21-11 (4.7) Ready',
      flagship: false,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'config-only',
            projectPaths: {
              projectRoot:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程',
              ecuOutputDirectory:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程/out/config-only-gendata',
              buildDirectory:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程/out/build',
              dbcExportDirectory:
                '/workspace/汽车电子平台工程组/CortexM4_多版本外置MCAL_SDK_ConfigOnly_长路径接缝验证工程/out/dbc',
              externalSdkDirectory:
                '/workspace/汽车电子平台工程组/external-sdks/cortex-m4-autosar-classic-mcal-sdk-v2.18.0-r21-11-coherent-seam',
              ecuOutputIsDefault: false,
              buildIsDefault: true,
              dbcExportIsDefault: true,
            },
          },
          ...buildCanFdStressScenario({ withOverlap: false }),
          externalSdkProbe: buildExternalSdkReleaseProbe({
            sdkRoot:
              '/workspace/汽车电子平台工程组/external-sdks/cortex-m4-autosar-classic-mcal-sdk-v2.18.0-r21-11-coherent-seam',
            detectedAutosarRelease: '4.7',
            autosarReleaseDiagnostic: null,
            readyForConfigOnlyBuild: true,
            effectiveMinor: 7,
          }),
        }),
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="external-sdk-probe-btn"]');
        await page.locator('[data-testid="external-sdk-probe-btn"]').click();
        await page.waitForSelector('[data-testid="external-sdk-release-badge"]');
        await page.evaluate(() => {
          const seam = document.querySelector('[data-testid="delivery-external-sdk-seam"]');
          if (seam) seam.scrollIntoView({ block: 'start', behavior: 'instant' });
        });
      },
    },
    {
      id: 'delivery/external-sdk-unprobed',
      view: 'delivery',
      state: 'external-sdk-unprobed',
      kind: 'view',
      title: 'Delivery · External SDK Path Entered (Unprobed)',
      flagship: false,
      en1080: true,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'config-only',
            projectPaths: {
              projectRoot: '/workspace/demo-ecu',
              ecuOutputDirectory: '/workspace/demo-ecu/generated',
              buildDirectory: '/workspace/demo-ecu/build',
              dbcExportDirectory: '/workspace/demo-ecu/dbc',
              externalSdkDirectory: '/opt/vendor/s32k3-sdk',
              ecuOutputIsDefault: true,
              buildIsDefault: true,
              dbcExportIsDefault: true,
            },
          },
          ...buildCanFdStressScenario({ withOverlap: false }),
          externalSdkProbe: null,
        }),
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="external-sdk-unprobed-hint"]');
        await page.evaluate(() => {
          const seam = document.querySelector('[data-testid="delivery-external-sdk-seam"]');
          if (seam) seam.scrollIntoView({ block: 'start', behavior: 'instant' });
        });
      },
    },
    {
      id: 'delivery/external-sdk-compile-passed',
      view: 'delivery',
      state: 'external-sdk-compile-passed',
      kind: 'view',
      title: 'Delivery · External SDK Compile Passed (Localized Status, No Raw Seam Summary)',
      flagship: false,
      en1080: true,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'config-only',
            projectPaths: {
              projectRoot: '/workspace/demo-ecu',
              ecuOutputDirectory: '/workspace/demo-ecu/generated',
              buildDirectory: '/workspace/demo-ecu/build',
              dbcExportDirectory: '/workspace/demo-ecu/dbc',
              externalSdkDirectory: '/opt/vendor/s32k3-sdk',
              ecuOutputIsDefault: true,
              buildIsDefault: true,
              dbcExportIsDefault: true,
            },
          },
          ...buildCanFdStressScenario({ withOverlap: false }),
          externalSdkProbe: buildExternalSdkReleaseProbe({
            sdkRoot: '/opt/vendor/s32k3-sdk',
            detectedAutosarRelease: '4.7',
            autosarReleaseDiagnostic: null,
            readyForConfigOnlyBuild: true,
            effectiveMinor: 7,
          }),
          externalSdkBuild: {
            passed: true,
            sdkRoot: '/opt/vendor/s32k3-sdk',
            stage: 'passed',
            durationMs: 345,
            compiledUnits: 9,
            missingRequiredHeaders: [],
            summary:
              'Config-Only GenData CMake seam compiled 9 unit(s) cleanly against external SDK headers.',
            log: 'Build succeeded.',
            boundaryNotice: 'Software probe only.',
          },
        }),
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="external-sdk-probe-btn"]');
        await page.locator('[data-testid="external-sdk-probe-btn"]').click();
        await page.waitForSelector('[data-testid="external-sdk-verify-btn"]:not([disabled])');
        await page.locator('[data-testid="external-sdk-verify-btn"]').click();
        await page.waitForSelector('[data-testid="external-sdk-build-result"]');
        const resultText =
          (await page.locator('[data-testid="external-sdk-build-result"]').textContent()) || '';
        if (/\bseam\b|Config-Only GenData CMake/i.test(resultText)) {
          throw new Error(`Raw English seam summary leaked into DOM: ${resultText}`);
        }
        if (!resultText.includes('9') || !resultText.includes('345 ms')) {
          throw new Error(`Fixture externalSdkBuild did not pass through to DOM: ${resultText}`);
        }
        await page.evaluate(() => {
          const el = document.querySelector('[data-testid="external-sdk-boundary-notice"]');
          if (el) el.scrollIntoView({ block: 'end', behavior: 'instant' });
        });
      },
    },
    {
      id: 'delivery/host-verify-not-applicable',
      view: 'delivery',
      state: 'host-verify-not-applicable',
      kind: 'view',
      title: 'Delivery · Custom Body Project Green Build + Neutral Host Verify Not Applicable',
      flagship: true,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) => {
        const bodyInspection = buildBodyHostVerifyNotApplicableInspection();
        return makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'standalone-virtual-ecu',
          },
          workspace: makeWorkspace({ name: 'BodyControlEcu' }),
          projection: buildCanFdStressScenario({ withOverlap: false }).projection,
          integrationInspection: bodyInspection,
          generationPreview: makeGenerationPreview({ deliveryMode: 'standalone-virtual-ecu' }),
          handlers: {
            generate_ecu_project: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                outputDirectory: state.capabilities.projectPaths.ecuOutputDirectory,
                target: state.capabilities.target,
                deliveryMode: 'standalone-virtual-ecu',
                files: [
                  { path: 'CMakeLists.txt', owner: 'generated', status: 'unchanged' },
                  { path: 'generated/src/Com_PBcfg.c', owner: 'generated', status: 'changed' },
                ],
                issues: [],
              }),
            build_ecu: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                buildDirectory: state.capabilities.projectPaths.buildDirectory,
                binaryPath: `${state.capabilities.projectPaths.buildDirectory}/autra_virtual_ecu`,
                log: 'Configured and built BodyControlEcu virtual ECU binary cleanly (0 warnings).\n',
              }),
            verify_ecu: ({ inputFp, reply }) =>
              reply(inputFp, {
                outcome: 'not_applicable',
                passed: false,
                log: '',
                applicability: bodyInspection.hostVerification,
              }),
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
          .locator('[data-testid="ecu-delivery"] button.primary-button')
          .filter({ hasText: /构建|Build/i })
          .first();
        await buildBtn.click();
        await page.waitForSelector('[data-testid="delivery-open-testbench"]');
        await page.waitForSelector('[data-testid="host-verify-not-applicable-card"]');
        await page.evaluate(() => {
          const section = document.querySelector('[data-testid="delivery-host-verify-section"]');
          if (section) section.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
      },
    },
    {
      id: 'delivery/host-verify-passed',
      view: 'delivery',
      state: 'host-verify-passed',
      kind: 'view',
      title: 'Delivery · Reference DemoEcu Host Verification Passed',
      flagship: false,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) => {
        const refInspection = makeIntegrationInspection({
          hostVerification: {
            applicable: true,
            summary: {
              key: 'backend.integration.handoff.applicability_supported',
              params: {},
            },
            prerequisites: [
              {
                code: 'single_application_component',
                satisfied: true,
                message: {
                  key: 'backend.integration.handoff.prereq_single_swc_ok',
                  params: { component: 'EchoApplication' },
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
          workspace: makeWorkspace({ name: 'DemoEcu' }),
          projection: buildCanFdStressScenario({ withOverlap: false }).projection,
          integrationInspection: refInspection,
          generationPreview: makeGenerationPreview({ deliveryMode: 'standalone-virtual-ecu' }),
          handlers: {
            generate_ecu_project: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                outputDirectory: state.capabilities.projectPaths.ecuOutputDirectory,
                target: state.capabilities.target,
                deliveryMode: 'standalone-virtual-ecu',
                files: [
                  { path: 'CMakeLists.txt', owner: 'generated', status: 'unchanged' },
                  { path: 'generated/src/Com_PBcfg.c', owner: 'generated', status: 'changed' },
                ],
                issues: [],
              }),
            build_ecu: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                buildDirectory: state.capabilities.projectPaths.buildDirectory,
                binaryPath: `${state.capabilities.projectPaths.buildDirectory}/ecu_host_batch`,
                log: 'Configured and built DemoEcu virtual ECU binary cleanly (0 warnings).\n',
              }),
            verify_ecu: ({ inputFp, reply }) =>
              reply(inputFp, {
                outcome: 'passed',
                passed: true,
                log: 'protocol=echo PASS\nprotocol=ncr-recovery PASS\nprotocol=malformed PASS\nECU_HANDOFF_VERIFY PASS: CMake + CTest + HostBatchV2 reference echo, N_Cr recovery, and malformed admission passed.\n',
                events: [],
                applicability: refInspection.hostVerification,
              }),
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
          .locator('[data-testid="ecu-delivery"] button.primary-button')
          .filter({ hasText: /构建|Build/i })
          .first();
        await buildBtn.click();
        await page.waitForSelector('[data-testid="delivery-open-testbench"]');
        const verifyBtn = page
          .locator('[data-testid="delivery-host-verify-section"] button.primary-button')
          .first();
        await verifyBtn.click();
        await page.waitForSelector('.stage-list .stage.done:nth-child(5)');
        await page.evaluate(() => {
          const section = document.querySelector('[data-testid="delivery-host-verify-section"]');
          if (section) section.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
      },
    },
    {
      id: 'delivery/host-verify-failed',
      view: 'delivery',
      state: 'host-verify-failed',
      kind: 'view',
      title: 'Delivery · Reference DemoEcu Build Green + Host Verification Assertion Failed',
      flagship: false,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) => {
        const refInspection = makeIntegrationInspection({
          hostVerification: {
            applicable: true,
            summary: {
              key: 'backend.integration.handoff.applicability_supported',
              params: {},
            },
            prerequisites: [
              {
                code: 'single_application_component',
                satisfied: true,
                message: {
                  key: 'backend.integration.handoff.prereq_single_swc_ok',
                  params: { component: 'EchoApplication' },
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
          workspace: makeWorkspace({ name: 'DemoEcu' }),
          projection: buildCanFdStressScenario({ withOverlap: false }).projection,
          integrationInspection: refInspection,
          generationPreview: makeGenerationPreview({ deliveryMode: 'standalone-virtual-ecu' }),
          handlers: {
            generate_ecu_project: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                outputDirectory: state.capabilities.projectPaths.ecuOutputDirectory,
                target: state.capabilities.target,
                deliveryMode: 'standalone-virtual-ecu',
                files: [
                  { path: 'CMakeLists.txt', owner: 'generated', status: 'unchanged' },
                  { path: 'generated/src/Com_PBcfg.c', owner: 'generated', status: 'changed' },
                ],
                issues: [],
              }),
            build_ecu: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                buildDirectory: state.capabilities.projectPaths.buildDirectory,
                binaryPath: `${state.capabilities.projectPaths.buildDirectory}/ecu_host_batch`,
                log: 'Configured and built DemoEcu virtual ECU binary cleanly (0 warnings).\n',
              }),
            verify_ecu: ({ inputFp, reply }) =>
              reply(inputFp, {
                outcome: 'failed',
                passed: false,
                log: 'Reference echo verification failed:\nexpected tx data=11223344, observed data=deadbeef\n',
                events: [],
                applicability: refInspection.hostVerification,
              }),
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
          .locator('[data-testid="ecu-delivery"] button.primary-button')
          .filter({ hasText: /构建|Build/i })
          .first();
        await buildBtn.click();
        await page.waitForSelector('[data-testid="delivery-open-testbench"]');
        const verifyBtn = page
          .locator('[data-testid="delivery-host-verify-section"] button.primary-button')
          .first();
        await verifyBtn.click();
        await page.waitForSelector('.stage-list .stage.failed:nth-child(5)');
        await page.evaluate(() => {
          const section = document.querySelector('[data-testid="delivery-host-verify-section"]');
          if (section) section.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
      },
    },

    // ============================================================
    // View 8: TestbenchView (虚拟 ECU 测试台) — 2 states
    // ============================================================
    {
      id: 'testbench/blocked',
      view: 'testbench',
      state: 'blocked',
      kind: 'view',
      title: 'Testbench · Blocked Prereqs Banner (Missing Tools + Uninitialized App)',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            toolError: 'CMake / Ninja / C compiler required for Virtual ECU build',
          },
          workspace: makeWorkspace({
            name: 'UninitBlockedEcu',
            applicationInitialized: false,
          }),
          projection: buildCanFdStressScenario({ withOverlap: false }).projection,
          testbenchSnapshot: blockedTbSnapshot,
          toolchainDoctor: makeToolchainDoctorReport({
            overallStatus: 'blocked',
            tools: makeToolchainDoctorReport().tools.map((tool) => ({
              ...tool,
              status: 'missing',
              resolvedPath: null,
              version: null,
              rawVersionLine: null,
              source: 'not_found',
              detail: 'Not found in PATH',
            })),
          }),
        }),
      navigate: async (page) => {
        await page.locator('[data-testid="nav-rail-testbench"]').click();
        await page.waitForSelector('[data-testid="tb-prereq-strip"]');
      },
    },
    {
      id: 'testbench/running-stress',
      view: 'testbench',
      state: 'running-stress',
      kind: 'view',
      title: 'Testbench · Running + Collapsed Advanced Panels + Live Traffic + Notification Center',
      flagship: true,
      en1080: true,
      localStorage: {
        'autra.shell.notifications.v1': {
          version: 1,
          items: [
            {
              id: 'notif-1',
              tone: 'success',
              fallbackText: 'Virtual ECU compiled and started (v1.4) in 1.2s',
              createdAt: FROZEN_TIMESTAMP_MS - 30000,
              updatedAt: FROZEN_TIMESTAMP_MS - 30000,
              read: false,
              count: 1,
            },
            {
              id: 'notif-2',
              tone: 'warning',
              fallbackText: 'DTC 0x120001 confirmed on PowertrainInverterOverTemperatureFault',
              createdAt: FROZEN_TIMESTAMP_MS - 12000,
              updatedAt: FROZEN_TIMESTAMP_MS - 12000,
              read: false,
              count: 2,
            },
            {
              id: 'notif-3',
              tone: 'info',
              fallbackText: 'UDS 0x10 03 Extended Diagnostic Session activated (S3 = 5000ms)',
              createdAt: FROZEN_TIMESTAMP_MS - 5000,
              updatedAt: FROZEN_TIMESTAMP_MS - 5000,
              read: true,
              count: 1,
            },
          ],
        },
      },
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'RunningVirtualEcu' }),
          projection: diagProjection,
          testbenchSnapshot: runningTbSnapshot,
          handlers: buildTestbenchHandlers(),
        }),
      navigate: async (page) => {
        await page.locator('[data-testid="nav-rail-testbench"]').click();
        await page.waitForSelector('[data-testid="tb-trace-list"]', { timeout: 8000 });
        await page.locator('.tb-pin').nth(2).press('Enter');
        // Open real Notification Center popover via statusbar trigger and assert popover renders items
        const bellBtn = page.locator('[data-testid="statusbar-notifications-trigger"]');
        await bellBtn.waitFor({ state: 'visible', timeout: 5000 });
        await bellBtn.click();
        const popover = page.locator('[data-testid="notification-center-popover"]');
        await popover.waitFor({ state: 'visible', timeout: 5000 });
        const itemCount = await popover.locator('[data-testid="notification-item"]').count();
        if (itemCount < 1) {
          throw new Error(
            `Expected >= 1 notification item inside notification-center-popover, found ${itemCount}`,
          );
        }
      },
    },
    {
      id: 'testbench/exited-abnormal',
      view: 'testbench',
      state: 'exited-abnormal',
      kind: 'view',
      title: 'Testbench · Abnormal Process Exit & Dem Stopped State (#1283)',
      flagship: false,
      en1080: true,
      localStorage: {
        'autra.testbench.runtime.expanded.v1': 'true',
      },
      buildSession: ({ theme, language }) => {
        const exitedSnapshot = structuredClone(runningTbSnapshot);
        exitedSnapshot.state = 'stopped';
        exitedSnapshot.freshness = 'fresh';
        exitedSnapshot.runtimeObservation = null;
        exitedSnapshot.sessionGeneration = 1;
        exitedSnapshot.unexpectedExit = {
          generation: 1,
          sessionId: exitedSnapshot.sessionId,
          error: {
            key: 'backend.testbench.process_exited',
            params: { detail: 'exit_code=7; stdout: lifecycle=Closed state=Failed reason=13' },
          },
        };
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'ExitedVirtualEcu' }),
          projection: diagProjection,
          testbenchSnapshot: exitedSnapshot,
          handlers: buildTestbenchHandlers(),
        });
      },
      navigate: async (page) => {
        await page.locator('[data-testid="nav-rail-testbench"]').click();
        await page.waitForSelector('[data-testid="tb-process-exited-box"]', { timeout: 8000 });
        await page.waitForSelector('[data-testid="tb-rt-dtc-summary"]', { timeout: 8000 });
      },
    },
    {
      id: 'testbench/dem-no-0x19',
      view: 'testbench',
      state: 'dem-no-0x19',
      kind: 'view',
      title: 'Testbench · Running ECU with Dem Configured but UDS 0x19 Disabled (#1283)',
      flagship: false,
      localStorage: {
        'autra.testbench.runtime.expanded.v1': 'true',
      },
      buildSession: ({ theme, language }) => {
        const no0x19Snapshot = structuredClone(runningTbSnapshot);
        no0x19Snapshot.catalog.diagnostic.supportedServices = [0x10, 0x22, 0x2e, 0x3e];
        no0x19Snapshot.runtimeObservation.dtcSummary = {
          available: false,
          queriedEpochMs: null,
          confirmedCount: 0,
          pendingCount: 0,
          totalConfigured: 1,
          activeDtcs: [],
        };
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'DemNo0x19Ecu' }),
          projection: diagProjection,
          testbenchSnapshot: no0x19Snapshot,
          handlers: buildTestbenchHandlers(),
        });
      },
      navigate: async (page) => {
        await page.locator('[data-testid="nav-rail-testbench"]').click();
        await page.waitForSelector(
          '[data-testid="tb-rt-dtc-summary"][data-dem-state="missing-read-service"]',
          { timeout: 8000 },
        );
      },
    },
    {
      id: 'testbench/narrow-dual-tree',
      view: 'testbench',
      state: 'narrow-dual-tree',
      kind: 'view',
      title: 'Testbench · 1080×720 Default Left Tree Open Side-by-Side Dual Column (#1321)',
      fullMatrix: true,
      flagship: false,
      en1080: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'RunningVirtualEcu' }),
          projection: diagProjection,
          testbenchSnapshot: buildTestbenchSnapshot({ running: true }),
          handlers: {
            ...buildTestbenchHandlers(),
            save_integration: ({ state, inputFp, reply }) =>
              reply(inputFp, {
                workspace: state.workspace,
                error:
                  'Permission denied (os error 13): /workspace/ecu-projects/running-virtual-ecu/ecuc.arxml',
              }),
            build_testbench_ecu: () => {
              throw new Error('ninja: build stopped: subcommand failed in CanIf_Cfg.c');
            },
          },
        }),
      navigate: async (page) => {
        await page.locator('[data-testid="nav-rail-testbench"]').click();
        await page.waitForSelector('[data-testid="tb-trace-list"]', { timeout: 8000 });
        await page.locator('[data-testid="layout-toggle-left"]').click();
        await page.waitForFunction(
          () => {
            const tree = document.querySelector('.project-tree');
            const stage = document.querySelector('[data-testid="virtual-ecu-testbench"]');
            return (
              tree &&
              tree.getBoundingClientRect().width >= 200 &&
              stage?.getAttribute('data-layout-mode') === 'dual'
            );
          },
          null,
          { timeout: 8000 },
        );
      },
      afterCapture: async (page) => {
        const violations = [];
        const checkDualGeometry = async (
          label,
          {
            activeMonitorSelector = '[data-testid="tb-trace-list"]',
            activeUdsPanelSelector = null,
            requireSendInView = true,
            allowScrollForSend = false,
            requireMonitorBeforeScroll = true,
          } = {},
        ) => {
          const g = await page.evaluate(
            ({ monSel, udsSel, allowScroll }) => {
              const docContent = document.querySelector('.document-content');
              const getScrollport = (el) => {
                let top = 0;
                let bottom = window.innerHeight;
                let left = 0;
                let right = window.innerWidth;
                let cur = el?.parentElement ?? null;
                while (cur && cur !== document.documentElement && cur !== document.body) {
                  const st = getComputedStyle(cur);
                  const ovY = st.overflowY || st.overflow || '';
                  const ovX = st.overflowX || st.overflow || '';
                  const cr = cur.getBoundingClientRect();
                  if (
                    cr.height > 0 &&
                    (ovY === 'auto' || ovY === 'scroll' || ovY === 'hidden' || ovY === 'clip')
                  ) {
                    top = Math.max(top, cr.top);
                    bottom = Math.min(bottom, cr.bottom);
                  }
                  if (
                    cr.width > 0 &&
                    (ovX === 'auto' || ovX === 'scroll' || ovX === 'hidden' || ovX === 'clip')
                  ) {
                    left = Math.max(left, cr.left);
                    right = Math.min(right, cr.right);
                  }
                  cur = cur.parentElement;
                }
                return { top, bottom, left, right };
              };
              const measure = (el) => {
                if (!el) {
                  return {
                    exists: false,
                    fullyInView: false,
                    intersects: false,
                    visibleHeight: 0,
                    visibleTop: 9999,
                    hit: false,
                  };
                }
                const r = el.getBoundingClientRect();
                const vp = getScrollport(el);
                const visibleTop = Math.max(r.top, vp.top);
                const visibleBottom = Math.min(r.bottom, vp.bottom);
                const visibleLeft = Math.max(r.left, vp.left);
                const visibleRight = Math.min(r.right, vp.right);
                const visibleHeight = visibleBottom - visibleTop;
                const visibleWidth = visibleRight - visibleLeft;
                const minH = Math.min(r.height, 32);
                const fullyInView =
                  r.width > 0 &&
                  r.height > 0 &&
                  r.top >= vp.top - 1 &&
                  r.bottom <= vp.bottom + 1 &&
                  r.left >= vp.left - 1 &&
                  r.right <= vp.right + 1;
                const intersects =
                  r.width > 0 && r.height > 0 && visibleWidth > 0 && visibleHeight >= minH - 1;
                let hit = false;
                if (visibleWidth > 1 && visibleHeight > 1) {
                  const ptEl = document.elementFromPoint(
                    visibleLeft + visibleWidth / 2,
                    visibleTop + visibleHeight / 2,
                  );
                  hit = Boolean(ptEl && (el.contains(ptEl) || ptEl.contains(el)));
                }
                return {
                  exists: true,
                  width: Math.round(r.width),
                  height: Math.round(r.height),
                  top: Math.round(r.top),
                  bottom: Math.round(r.bottom),
                  vpTop: Math.round(vp.top),
                  vpBottom: Math.round(vp.bottom),
                  visibleTop: Math.round(visibleTop),
                  visibleHeight: Math.round(visibleHeight),
                  fullyInView,
                  intersects,
                  hit,
                };
              };

              const stage = document.querySelector('[data-testid="virtual-ecu-testbench"]');
              const stim = stage?.querySelector('.tb-col-stimulus');
              const mon = stage?.querySelector('.tb-col-monitor');
              const sendBtn = stage?.querySelector('[data-testid="tb-send-can-btn"]');
              const activeMonitor = stage?.querySelector(monSel);
              const activeUdsPanel = udsSel ? stage?.querySelector(udsSel) : null;
              const stimR = stim?.getBoundingClientRect();
              const monR = mon?.getBoundingClientRect();
              const overflows = [];
              for (const sel of [
                '.testbench-stage',
                '.tb-col-stimulus',
                '.tb-col-monitor',
                '.tb-table-wrap',
                ...(udsSel ? [udsSel] : []),
              ]) {
                const el = document.querySelector(sel);
                if (el && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) {
                  overflows.push(`${sel}: ${el.scrollWidth}>${el.clientWidth}`);
                }
              }

              const monitorBox = measure(activeMonitor);
              let sendBox = measure(sendBtn);
              let monitorAfterScroll = monitorBox;
              if (allowScroll && sendBtn && (!sendBox.fullyInView || !sendBox.hit)) {
                const prevScrollTop = docContent?.scrollTop ?? 0;
                sendBtn.scrollIntoView({ block: 'center', behavior: 'auto' });
                sendBox = measure(sendBtn);
                monitorAfterScroll = measure(activeMonitor);
                if (docContent) docContent.scrollTop = prevScrollTop;
              }
              const udsPanelBox = udsSel ? measure(activeUdsPanel) : null;
              return {
                mode: stage?.getAttribute('data-layout-mode'),
                compactPane: stage?.getAttribute('data-compact-pane'),
                stimHidden: stim?.hidden ?? true,
                monHidden: mon?.hidden ?? true,
                sideBySide:
                  Boolean(stimR && monR) &&
                  Math.abs(stimR.top - monR.top) <= 2 &&
                  monR.left - stimR.right >= 10 &&
                  monR.left - stimR.right <= 14,
                gap: stimR && monR ? Math.round(monR.left - stimR.right) : null,
                sendBox,
                monitorBox,
                monitorAfterScroll,
                udsPanelBox,
                foldLimit: Math.round(window.innerHeight * 0.72),
                overflows,
              };
            },
            {
              monSel: activeMonitorSelector,
              udsSel: activeUdsPanelSelector,
              allowScroll: allowScrollForSend,
            },
          );
          if (g.mode !== 'dual' || g.compactPane !== null || g.stimHidden || g.monHidden) {
            violations.push({
              category: 'testbench-responsive-dual',
              selector: '[data-testid="virtual-ecu-testbench"]',
              message: `${label}: expected dual mode with both columns visible, got ${JSON.stringify(g)}`,
            });
          }
          if (!g.sideBySide) {
            violations.push({
              category: 'testbench-responsive-dual',
              selector: '.tb-split',
              message: `${label}: expected side-by-side columns with 12px gap, got gap=${g.gap}`,
            });
          }
          if (g.overflows.length > 0) {
            violations.push({
              category: 'testbench-responsive-overflow',
              selector: '.testbench-stage',
              message: `${label}: horizontal overflow ${g.overflows.join(', ')}`,
            });
          }
          if (
            requireMonitorBeforeScroll &&
            (!g.monitorBox.intersects || g.monitorBox.visibleTop >= g.foldLimit)
          ) {
            violations.push({
              category: 'testbench-responsive-fold',
              selector: activeMonitorSelector,
              message: `${label}: monitor content not intersecting scrollport above fold (${JSON.stringify(g.monitorBox)}, foldLimit=${g.foldLimit})`,
            });
          }
          if (requireSendInView || allowScrollForSend) {
            if (!g.sendBox.fullyInView || !g.sendBox.hit) {
              violations.push({
                category: 'testbench-responsive-fold',
                selector: '[data-testid="tb-send-can-btn"]',
                message: `${label}: send button not reachable/hit-testable in scrollport (${JSON.stringify(g.sendBox)})`,
              });
            }
            if (allowScrollForSend && !g.monitorAfterScroll.intersects) {
              violations.push({
                category: 'testbench-responsive-fold',
                selector: activeMonitorSelector,
                message: `${label}: monitor lost scrollport visibility when reaching send button (${JSON.stringify(g.monitorAfterScroll)})`,
              });
            }
          }
          if (
            activeUdsPanelSelector &&
            (!g.udsPanelBox?.exists || g.udsPanelBox.width <= 0 || g.udsPanelBox.height <= 0)
          ) {
            violations.push({
              category: 'testbench-responsive-uds',
              selector: activeUdsPanelSelector,
              message: `${label}: active UDS panel missing or collapsed (${JSON.stringify(g.udsPanelBox)})`,
            });
          }
          return g;
        };

        await checkDualGeometry('initial-tree-open', { requireSendInView: true });
        await page.locator('[data-testid="tb-send-can-btn"]').click({ trial: true });

        // Sweep Monitor sub-tabs (Signals, UDS, Logs, Traces) and assert active pane & send reachability.
        for (const [tabId, contentSel] of [
          ['tb-tab-signals', '[data-testid="tb-signal-table"]'],
          ['tb-tab-uds', '.tb-uds-detail'],
          ['tb-tab-logs', '[data-testid="tb-logs-view"]'],
          ['tb-tab-traces', '[data-testid="tb-trace-list"]'],
        ]) {
          await page.locator(`[data-testid="${tabId}"]`).click();
          await page.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
          );
          await checkDualGeometry(`monitor-${tabId}`, {
            activeMonitorSelector: contentSel,
            requireSendInView: true,
          });
        }
        for (const [udsTabId, panelSel] of [
          ['tb-uds-tab-did', '[data-testid="tb-uds-panel-did"]'],
          ['tb-uds-tab-routine', '[data-testid="tb-uds-panel-routine"]'],
          ['tb-uds-tab-dtc', '[data-testid="tb-uds-panel-dtc"]'],
          ['tb-uds-tab-raw', '[data-testid="tb-uds-panel-raw"]'],
          ['tb-uds-tab-session', '[data-testid="tb-uds-panel-session"]'],
        ]) {
          await page.locator(`[data-testid="${udsTabId}"]`).click();
          await page.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
          );
          await checkDualGeometry(`uds-${udsTabId}`, {
            activeUdsPanelSelector: panelSel,
            requireSendInView: true,
          });
        }

        // Toggle bottom tool window open & closed: verify #1314 >= 180px floor, monitor visibility & send reachability.
        await page.locator('[data-testid="layout-toggle-bottom"]').click();
        await page.waitForSelector('.bottom-tools.is-open', { timeout: 5000 });
        const docContentHeight = await page.evaluate(
          () => document.querySelector('.document-content')?.getBoundingClientRect().height ?? 0,
        );
        if (docContentHeight < 179) {
          violations.push({
            category: 'testbench-bottom-floor',
            selector: '.document-content',
            message: `Bottom drawer compressed .document-content below 180px floor (${Math.round(docContentHeight)}px)`,
          });
        }
        await checkDualGeometry('bottom-drawer-open', {
          requireSendInView: false,
          allowScrollForSend: true,
        });
        await page.locator('[data-testid="layout-toggle-bottom"]').click();
        await page.waitForFunction(() => !document.querySelector('.bottom-tools.is-open'), null, {
          timeout: 5000,
        });

        // Trigger dual in-flow notices (Ctrl+S persistent save error + rebuild error) & verify reachability.
        await page.keyboard.press('Control+s');
        await page.waitForSelector(
          '[data-testid="workspace-notice-toast"][data-persistent="true"]',
          {
            timeout: 5000,
          },
        );
        await page.locator('[data-testid="tb-rebuild-btn"]').click();
        await page.waitForFunction(
          () => document.querySelectorAll('[data-testid="workspace-notice-toast"]').length === 2,
          null,
          { timeout: 5000 },
        );
        // Build failure also renders an inline alert box above .tb-split; verify the alert is shown
        // and scrolling .document-content brings sendBtn & live monitor simultaneously into scrollport.
        await page.waitForSelector(
          '[data-testid="tb-runtime-error-box"], [data-testid="tb-error-box"]',
          { timeout: 5000 },
        );
        await checkDualGeometry('dual-notices-open', {
          requireSendInView: false,
          allowScrollForSend: true,
          requireMonitorBeforeScroll: false,
        });
        const closeBtns = page.locator(
          '[data-testid="workspace-notice-toast"] .notice-toast-close',
        );
        while ((await closeBtns.count()) > 0) {
          await closeBtns.first().click();
          await page.waitForTimeout(40);
        }

        // Cross below 720px threshold -> compact mode with live reply summary -> Send updates unique epoch + payload.
        const vpBefore = page.viewportSize();
        await page.evaluate(() => {
          const shell = document.querySelector('[data-testid="app-shell"]');
          if (shell) shell.style.setProperty('--panel-tree-width', '340px');
        });
        if (vpBefore && vpBefore.width > 1280) {
          await page.locator('[data-testid="layout-toggle-right"]').click();
        }
        await page.waitForSelector(
          '[data-testid="virtual-ecu-testbench"][data-layout-mode="compact"]',
          { timeout: 5000 },
        );
        const countBefore = Number(
          (await page.locator('[data-testid="tb-compact-trace-count"]').textContent()) || '0',
        );
        await page.locator('.tb-signal-input').first().fill('4660');
        await page.locator('[data-testid="tb-send-can-btn"]').click();
        await page.waitForFunction(
          (prev) =>
            Number(
              document.querySelector('[data-testid="tb-compact-trace-count"]')?.textContent || '0',
            ) >=
            prev + 2,
          countBefore,
          { timeout: 5000 },
        );
        const summaryText =
          (await page.locator('[data-testid="tb-live-summary-bar"]').textContent()) || '';
        for (const expectedToken of ['0x110', '1270 ms', 'C8 06 34 00 00 00 00 00']) {
          if (!summaryText.includes(expectedToken)) {
            violations.push({
              category: 'testbench-compact-summary',
              selector: '[data-testid="tb-live-summary-bar"]',
              message: `Expected live summary bar to contain unique reply token "${expectedToken}", got "${summaryText}"`,
            });
          }
        }
        await page.locator('[data-testid="tb-live-summary-jump"]').click();
        await page.waitForSelector(
          '[data-testid="virtual-ecu-testbench"][data-compact-pane="monitor"]',
          { timeout: 5000 },
        );

        // Restore tree width and verify 719 / 720 / 721 px exact stage content-width boundary behavior.
        if (vpBefore && vpBefore.width > 1280) {
          await page.locator('[data-testid="layout-toggle-right"]').click();
        }
        await page.evaluate(() => {
          const shell = document.querySelector('[data-testid="app-shell"]');
          if (shell) shell.style.setProperty('--panel-tree-width', '220px');
        });
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        const measureStageContentW = () =>
          page.evaluate(() => {
            const el = document.querySelector('[data-testid="virtual-ecu-testbench"]');
            if (!el) return 0;
            const split = el.querySelector('.tb-split');
            const splitW = split?.getBoundingClientRect().width ?? 0;
            if (splitW > 0) return Math.floor(splitW);
            const cs = getComputedStyle(el);
            const padX =
              (Number.parseFloat(cs.paddingLeft) || 0) + (Number.parseFloat(cs.paddingRight) || 0);
            const rectW = el.getBoundingClientRect().width;
            return Math.floor((rectW > 0 ? rectW : el.clientWidth) - padX);
          });
        const boundaryHeight = vpBefore?.height ?? 720;
        let probeVpW = vpBefore?.width ?? 1080;
        for (const targetContentW of [719, 720, 721]) {
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const curW = await measureStageContentW();
            if (curW === targetContentW) break;
            probeVpW += targetContentW - curW;
            await page.setViewportSize({ width: probeVpW, height: boundaryHeight });
            await page.evaluate(
              () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
            );
          }
          const actualW = await measureStageContentW();
          if (actualW !== targetContentW) {
            violations.push({
              category: 'testbench-boundary-width',
              selector: '[data-testid="virtual-ecu-testbench"]',
              message: `Failed to calibrate exact ${targetContentW}px stage net width (got ${actualW}px)`,
            });
          } else if (targetContentW === 719) {
            const b719 = await page.evaluate(() => {
              const stage = document.querySelector('[data-testid="virtual-ecu-testbench"]');
              const split = stage?.querySelector('.tb-split');
              const dock = stage?.querySelector('[data-testid="tb-compact-dock"]');
              const cols = split
                ? getComputedStyle(split).gridTemplateColumns.trim().split(/\s+/).length
                : 0;
              return {
                mode: stage?.getAttribute('data-layout-mode'),
                dockVisible: Boolean(dock && dock.getBoundingClientRect().height > 0),
                cols,
                overflow: Boolean(stage && stage.scrollWidth > stage.clientWidth + 1),
              };
            });
            if (b719.mode !== 'compact' || !b719.dockVisible || b719.cols !== 1 || b719.overflow) {
              violations.push({
                category: 'testbench-boundary-width',
                selector: '[data-testid="virtual-ecu-testbench"]',
                message: `719px boundary expected clean single-column compact mode, got ${JSON.stringify(b719)}`,
              });
            }
          } else {
            await checkDualGeometry(`boundary-${targetContentW}px`, {
              requireSendInView: true,
            });
          }
        }

        // Resize round-trip (1080x720 <-> 1440x900) with geometry assertion AT intermediate viewport too.
        const altVp =
          vpBefore && vpBefore.width <= 1080
            ? { width: 1440, height: 900 }
            : { width: 1080, height: 720 };
        await page.setViewportSize(altVp);
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        await checkDualGeometry(`roundtrip-intermediate-${altVp.width}x${altVp.height}`, {
          requireSendInView: true,
        });
        if (vpBefore) {
          await page.setViewportSize(vpBefore);
          await page.evaluate(
            () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
          );
        }
        await checkDualGeometry('after-roundtrip-restore', { requireSendInView: true });
        return violations;
      },
    },
    {
      id: 'testbench/narrow-compact-summary',
      view: 'testbench',
      state: 'narrow-compact-summary',
      kind: 'view',
      title: 'Testbench · Ultra-Narrow Single-Column Master-Detail with Live Reply Summary (#1321)',
      fullMatrix: true,
      flagship: false,
      en1080: false,
      localStorage: {
        'autra.shell.treeWidth': '320',
      },
      buildSession: ({ theme, language }) => {
        const compactSnapshot = buildTestbenchSnapshot({ running: true });
        const rxFrame = compactSnapshot.catalog?.frames?.find((f) => f.id === 'rx-chassis-100');
        if (rxFrame) {
          rxFrame.dlc = 64;
          const extraSignals = Array.from({ length: 12 }, (_, idx) => {
            const num = idx + 1;
            const sigName = `ChassisTelemetryAux${String(num).padStart(2, '0')}`;
            return {
              id: `sig-aux-${num}`,
              name: sigName,
              comSignalPath: `/Configuration/Com/Config/${sigName}`,
              framePath: rxFrame.framePath,
              startBit: 32 + idx * 16,
              bitLength: 16,
              bigEndian: false,
              signed: false,
              nativeType: 'uint16',
              signalKind: 'integer',
              signalGroup: null,
              initialValue: 0,
              minValue: 0,
              maxValue: 65535,
            };
          });
          rxFrame.signals.push(...extraSignals);
        }
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'RunningVirtualEcu' }),
          projection: diagProjection,
          testbenchSnapshot: compactSnapshot,
          handlers: buildTestbenchHandlers(),
        });
      },
      navigate: async (page, baseline) => {
        await page.locator('[data-testid="nav-rail-testbench"]').click();
        await page.waitForSelector('[data-testid="tb-trace-list"]', { timeout: 8000 });
        await page.locator('[data-testid="layout-toggle-left"]').click();
        if (baseline.viewport.width > 1280) {
          await page.locator('[data-testid="layout-toggle-right"]').click();
        }
        await page.waitForSelector(
          '[data-testid="virtual-ecu-testbench"][data-layout-mode="compact"]',
          { timeout: 8000 },
        );
        await page.waitForSelector('[data-testid="tb-live-summary-bar"]', { timeout: 8000 });
      },
      afterCapture: async (page) => {
        const violations = [];
        const scrollToControlBelowDock = async (selector) =>
          page.evaluate((sel) => {
            const scroller = document.querySelector('.document-content');
            const target = document.querySelector(sel);
            const dock = document.querySelector('[data-testid="tb-compact-dock"]');
            if (!scroller || !target) return { scrollTop: 0 };
            const scRect = scroller.getBoundingClientRect();
            const dockH = dock ? dock.getBoundingClientRect().height : 84;
            const targetR = target.getBoundingClientRect();
            const desiredTop = scRect.top + dockH + Math.max(24, (scRect.height - dockH) * 0.45);
            scroller.scrollTop += targetR.top - desiredTop;
            return { scrollTop: Math.round(scroller.scrollTop) };
          }, selector);

        const assertStickyAndActionInScrollport = async (label, buttonSel, expectedTokens) => {
          const check = await page.evaluate(
            ({ sel, tokens }) => {
              const scroller = document.querySelector('.document-content');
              const dock = document.querySelector('[data-testid="tb-compact-dock"]');
              const summary = document.querySelector('[data-testid="tb-live-summary-bar"]');
              const btn = document.querySelector(sel);
              if (!scroller || !dock || !summary || !btn) {
                return { missing: true };
              }
              const scR = scroller.getBoundingClientRect();
              const vpTop = Math.max(0, scR.top);
              const vpBottom = Math.min(window.innerHeight, scR.bottom);
              const vpLeft = Math.max(0, scR.left);
              const vpRight = Math.min(window.innerWidth, scR.right);
              const dockR = dock.getBoundingClientRect();
              const sumR = summary.getBoundingClientRect();
              const btnR = btn.getBoundingClientRect();
              const insideVp = (r) =>
                r.width > 0 &&
                r.height > 0 &&
                r.top >= vpTop - 1 &&
                r.bottom <= vpBottom + 1 &&
                r.left >= vpLeft - 1 &&
                r.right <= vpRight + 1;
              const sumHitEl = document.elementFromPoint(
                sumR.left + sumR.width / 2,
                sumR.top + sumR.height / 2,
              );
              const btnHitEl = document.elementFromPoint(
                btnR.left + btnR.width / 2,
                btnR.top + btnR.height / 2,
              );
              const summaryText = summary.textContent || '';
              const missingTokens = tokens.filter((tok) => !summaryText.includes(tok));
              return {
                missing: false,
                scrollTop: Math.round(scroller.scrollTop),
                dockPinned: dockR.top >= vpTop - 1 && dockR.top <= vpTop + 8,
                summaryInView: insideVp(sumR),
                summaryHit: Boolean(sumHitEl && summary.contains(sumHitEl)),
                btnInView: insideVp(btnR),
                btnBelowDock: btnR.top >= dockR.bottom - 1,
                btnHit: Boolean(btnHitEl && btn.contains(btnHitEl)),
                missingTokens,
                summaryText,
                coords: {
                  vp: [Math.round(vpTop), Math.round(vpBottom)],
                  dock: [Math.round(dockR.top), Math.round(dockR.bottom)],
                  summary: [Math.round(sumR.top), Math.round(sumR.bottom)],
                  btn: [Math.round(btnR.top), Math.round(btnR.bottom)],
                },
              };
            },
            { sel: buttonSel, tokens: expectedTokens },
          );
          if (
            check.missing ||
            check.scrollTop <= 0 ||
            !check.dockPinned ||
            !check.summaryInView ||
            !check.summaryHit ||
            !check.btnInView ||
            !check.btnBelowDock ||
            !check.btnHit ||
            check.missingTokens.length > 0
          ) {
            violations.push({
              category: 'testbench-compact-sticky-summary',
              selector: buttonSel,
              message: `${label}: sticky summary or send button failed scrollport check (${JSON.stringify(check)})`,
            });
          }
        };

        // Scenario 1: Long signal list scrolled down -> CAN send -> summary + send button BOTH visible BEFORE any scroll-back.
        await page.locator('.tb-signal-input').first().fill('4660');
        await scrollToControlBelowDock('[data-testid="tb-send-can-btn"]');
        const sendBtn = page.locator('[data-testid="tb-send-can-btn"]');
        await sendBtn.click({ trial: true });
        const countBeforeCan = Number(
          (await page.locator('[data-testid="tb-compact-trace-count"]').textContent()) || '0',
        );
        await sendBtn.click();
        await page.waitForFunction(
          (prev) =>
            Number(
              document.querySelector('[data-testid="tb-compact-trace-count"]')?.textContent || '0',
            ) >=
            prev + 2,
          countBeforeCan,
          { timeout: 5000 },
        );
        await assertStickyAndActionInScrollport(
          'long-signal-can-send',
          '[data-testid="tb-send-can-btn"]',
          ['0x110', '1270 ms', 'C8 06 34 00 00 00 00 00'],
        );

        // Scenario 2: Scroll down to lower UDS Raw send -> send 22 F1 90 -> summary + UDS send button BOTH visible BEFORE any scroll-back.
        await page.locator('[data-testid="tb-uds-tab-raw"]').click();
        await page.waitForSelector('[data-testid="tb-custom-uds-input"]', { timeout: 5000 });
        await page.locator('[data-testid="tb-custom-uds-input"]').fill('22 F1 90');
        await scrollToControlBelowDock('[data-testid="tb-custom-uds-send"]');
        const udsSendBtn = page.locator('[data-testid="tb-custom-uds-send"]');
        await udsSendBtn.click({ trial: true });
        const countBeforeUds = Number(
          (await page.locator('[data-testid="tb-compact-trace-count"]').textContent()) || '0',
        );
        await udsSendBtn.click();
        await page.waitForFunction(
          (prev) =>
            Number(
              document.querySelector('[data-testid="tb-compact-trace-count"]')?.textContent || '0',
            ) >=
            prev + 2,
          countBeforeUds,
          { timeout: 5000 },
        );
        await assertStickyAndActionInScrollport(
          'lower-uds-raw-send',
          '[data-testid="tb-custom-uds-send"]',
          ['0x7E8', '1295 ms', '62 F1 90 AA BB'],
        );

        // Scenario 3: Keyboard-activate summary jump -> unmount summary, focus monitor tab, verify real scrollport intersection.
        const jumpBtn = page.locator('[data-testid="tb-live-summary-jump"]');
        await jumpBtn.focus();
        await page.keyboard.press('Enter');
        await page.waitForSelector(
          '[data-testid="virtual-ecu-testbench"][data-compact-pane="monitor"]',
          { timeout: 5000 },
        );
        const monitorJumpCheck = await page.evaluate(() => {
          const scroller = document.querySelector('.document-content');
          const scR = scroller?.getBoundingClientRect();
          const vpTop = scR ? Math.max(0, scR.top) : 0;
          const vpBottom = scR ? Math.min(window.innerHeight, scR.bottom) : window.innerHeight;
          const tracePane = document
            .querySelector('[data-testid="tb-trace-list"]')
            ?.closest('.tb-pane');
          const r = tracePane?.getBoundingClientRect();
          const visTop = r ? Math.max(r.top, vpTop) : 9999;
          const visBottom = r ? Math.min(r.bottom, vpBottom) : 0;
          const activeTestId = document.activeElement?.getAttribute?.('data-testid') ?? null;
          return {
            visibleHeight: Math.round(visBottom - visTop),
            visibleTop: Math.round(visTop),
            foldLimit: Math.round(window.innerHeight * 0.72),
            activeTestId,
            activeTag: document.activeElement?.tagName?.toLowerCase() ?? null,
          };
        });
        if (
          monitorJumpCheck.visibleHeight < 32 ||
          monitorJumpCheck.visibleTop >= monitorJumpCheck.foldLimit
        ) {
          violations.push({
            category: 'testbench-compact-monitor-jump',
            selector: '[data-testid="tb-trace-list"]',
            message: `After jumping to monitor in compact mode, monitor failed scrollport visibility (${JSON.stringify(monitorJumpCheck)})`,
          });
        }
        if (monitorJumpCheck.activeTestId !== 'tb-tab-traces') {
          violations.push({
            category: 'testbench-compact-focus-handoff',
            selector: '[data-testid="tb-live-summary-jump"]',
            message: `Expected keyboard jump focus handoff to tb-tab-traces, got ${JSON.stringify(monitorJumpCheck)}`,
          });
        }

        // Collapse side panels -> verify clean return to dual-column layout.
        const inspOpen = await page
          .locator('[data-testid="layout-toggle-right"]')
          .getAttribute('aria-pressed');
        if (inspOpen === 'true') {
          await page.locator('[data-testid="layout-toggle-right"]').click();
        }
        await page.locator('[data-testid="layout-toggle-left"]').click();
        await page.waitForSelector(
          '[data-testid="virtual-ecu-testbench"][data-layout-mode="dual"]',
          { timeout: 5000 },
        );
        return violations;
      },
    },

    // ============================================================
    // 4 Heavy Modal Sub-States (Real Chromium Layout & Font Wrapping)
    // ============================================================
    {
      id: 'modal/external-unsaved-conflict',
      view: 'modal',
      state: 'external-unsaved-conflict',
      kind: 'modal',
      title: 'Modal · 478px External Source Unsaved Conflict Long Paths (#1283)',
      flagship: false,
      en1080: true,
      buildSession: ({ theme, language }) => {
        const conflictSnapshot = structuredClone(runningTbSnapshot);
        conflictSnapshot.state = 'stopped';
        conflictSnapshot.freshness = 'stale';
        conflictSnapshot.staleReason = 'external_changes';
        conflictSnapshot.externalChanges = [
          'workspace/projects/powertrain/controller_v2/delivery/generated/src/CanIf_Cfg.c',
          'workspace/projects/powertrain/controller_v2/delivery/generated/src/CanIf_PBcfg.c',
        ];
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'ConflictLongPathEcu', dirty: true }),
          projection: diagProjection,
          testbenchSnapshot: conflictSnapshot,
        });
      },
      navigate: async (page) => {
        await page.locator('[data-testid="nav-rail-testbench"]').click();
        await page.waitForSelector('[data-testid="tb-external-reload-rebuild-btn"]', {
          timeout: 8000,
        });
        await page.locator('[data-testid="tb-external-reload-rebuild-btn"]').click();
        await page.waitForSelector('[data-testid="tb-external-unsaved-dialog"]', { timeout: 8000 });
      },
    },
    {
      id: 'modal/dbc-delta',
      view: 'modal',
      state: 'dbc-delta',
      kind: 'modal',
      title: 'Modal · DBC Import & Delta Update Preview',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          ...buildCanFdStressScenario({ withOverlap: false }),
          dbcChannels,
          dbcDeltaPreview,
          handlers: {
            'plugin:dialog|open': () => dbcDeltaPreview.dbcPath,
          },
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.waitForSelector('[data-testid="comm-detail-pane"]');
        const deltaBtn = page
          .locator(
            '[data-testid="comm-dbc-delta-btn"], button:has-text("更新 DBC"), button:has-text("Update DBC"), button:has-text("DBC")',
          )
          .first();
        await deltaBtn.click();
        await page.waitForSelector('[role="dialog"]');
        const pathInput = page.locator('[role="dialog"] input').first();
        if (await pathInput.isVisible().catch(() => false)) {
          await pathInput.fill(dbcDeltaPreview.dbcPath);
        }
        const previewBtn = page
          .locator(
            '[data-testid="dbc-delta-compare-btn"], [data-testid="dbc-delta-preview-btn"], [role="dialog"] button:has-text("预览"), [role="dialog"] button:has-text("Preview")',
          )
          .first();
        if (
          (await previewBtn.isVisible().catch(() => false)) &&
          (await previewBtn.isEnabled().catch(() => false))
        ) {
          await previewBtn.click();
          await page
            .waitForSelector('.dbc-delta-dialog.has-preview', { timeout: 5000 })
            .catch(() => {});
        }
      },
    },
    {
      id: 'modal/export-handoff',
      view: 'modal',
      state: 'export-handoff',
      kind: 'modal',
      title: 'Modal · Export ECU Handoff Package Tree + Diff Preview',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'config-only',
          },
          ...buildCanFdStressScenario({ withOverlap: false }),
          generationPreview: makeGenerationPreview({ deliveryMode: 'config-only' }),
        }),
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="ecu-delivery"]');
        const handoffCheckbox = page
          .locator('[data-testid="ecu-delivery"] input[type="checkbox"]')
          .first();
        if (await handoffCheckbox.isVisible().catch(() => false)) {
          await handoffCheckbox.check();
        }
        const previewBtn = page
          .locator('[data-testid="ecu-delivery"] button.primary-button')
          .filter({ hasText: /预览源码|Preview source/i })
          .first();
        await previewBtn.click();
        await page.waitForSelector('[data-testid="generation-preview-viewer"]');
      },
    },
    {
      id: 'modal/mode-switch-removal-preview',
      view: 'modal',
      state: 'mode-switch-removal-preview',
      kind: 'modal',
      title: 'Modal · Mode-Switch Managed File Removal Preview (~227 Removed + Preserved app/)',
      flagship: true,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) => {
        const { generationPreview, generationPreviewFiles } =
          buildModeSwitchRemovalPreviewFixture();
        return makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'config-only',
          },
          ...buildCanFdStressScenario({ withOverlap: false }),
          generationPreview,
          generationPreviewFiles,
        });
      },
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="ecu-delivery"]');
        const previewBtn = page
          .locator('[data-testid="ecu-delivery"] button.primary-button')
          .filter({ hasText: /预览源码|Preview source/i })
          .first();
        await previewBtn.click();
        await page.waitForSelector('[data-testid="generation-preview-viewer"]');
        await page.waitForSelector('[data-testid="gen-filter-removed"]');
        await page.waitForSelector('[data-testid="gen-filter-preserved"]');
        const detFileBtn = page.locator('button[data-file-path="bsw/diag/Det/src/Det.c"]');
        await detFileBtn.click();
        await page.waitForSelector('[data-testid="gen-removed-banner"]');
        await page.waitForSelector('[data-testid="gen-diff-view"]');
        for (const folder of ['bsw/com', 'bsw/diag/Dcm', 'bsw/diag/Dem']) {
          const toggle = page.locator(`button[data-folder-path="${folder}"]`);
          if (await toggle.isVisible().catch(() => false)) {
            await toggle.click();
          }
        }
        await page.evaluate(() => {
          const list = document.querySelector('.gen-file-list');
          if (list) list.scrollTop = 0;
        });
      },
    },
    {
      id: 'modal/mode-switch-stale-missing',
      view: 'modal',
      state: 'mode-switch-stale-missing',
      kind: 'modal',
      title:
        'Modal · Mode-Switch Preview Invalidated by Missing File (Confirm Disabled + Re-preview)',
      flagship: false,
      localStorage: makeTreeOpenLocalStorage(),
      buildSession: ({ theme, language }) => {
        const { generationPreview, generationPreviewFiles } =
          buildModeSwitchRemovalPreviewFixture();
        generationPreviewFiles['bsw/diag/Det/src/Det.c'] = {
          path: 'bsw/diag/Det/src/Det.c',
          status: 'missing',
          byteSize: 0,
          content: null,
        };
        return makeAutoOpenSession({
          capabilities: {
            appearance: theme,
            language,
            deliveryMode: 'config-only',
          },
          ...buildCanFdStressScenario({ withOverlap: false }),
          generationPreview,
          generationPreviewFiles,
        });
      },
      navigate: async (page) => {
        const deliveryNav = page
          .locator('.tool-rail .nav-rail-item')
          .filter({ has: page.locator('svg.lucide-code-2, svg.lucide-code-xml') })
          .first();
        await deliveryNav.click();
        await page.waitForSelector('[data-testid="ecu-delivery"]');
        const previewBtn = page
          .locator('[data-testid="ecu-delivery"] button.primary-button')
          .filter({ hasText: /预览源码|Preview source/i })
          .first();
        await previewBtn.click();
        await page.waitForSelector('[data-testid="generation-preview-viewer"]');
        const detFileBtn = page.locator('button[data-file-path="bsw/diag/Det/src/Det.c"]');
        await detFileBtn.click();
        await page.waitForSelector('[data-testid="gen-removed-missing"]');
        await page.waitForSelector('[data-testid="gen-preview-repreview"]');
      },
    },
    {
      id: 'modal/event-binding',
      view: 'modal',
      state: 'event-binding',
      kind: 'modal',
      title:
        'Modal · Bind RTE Event to Task (Disordered BSW Slots 1,9,10,11,12,2,3,7,8,0 -> 0-3, 7-12)',
      flagship: false,
      buildSession: ({ theme, language }) =>
        makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          workspace: makeWorkspace({ name: 'MultiInstanceSwcEcu' }),
          projection: makeProjection({
            objects: [
              makeModuleObject('Os'),
              makeObject(
                'obj-task-main',
                'mod-os',
                SCHED_MULTI_SWC_CONSTANTS.TASK_MAIN,
                'Task_AppControl_10ms',
                '/AUTOSAR/EcucDefs/Os/OsTask',
              ),
            ],
          }),
          assemblyProjection: multiSwcAssembly,
          handlers: buildAssemblyHandlers(),
        }),
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(3).click();
        await page.waitForSelector('[data-testid="sched-bind-event-btn"]');
        await page.locator('[data-testid="sched-bind-event-btn"]').click();
        await page.waitForSelector('[data-testid="event-bind-reserved-slots"]');
      },
    },
    {
      id: 'modal/can-channel-removal-last',
      view: 'modal',
      state: 'can-channel-removal-last',
      kind: 'modal',
      title: 'Modal · Remove Last CAN Channel (Zero-Channel State + Undoability)',
      flagship: false,
      en1080: true,
      buildSession: ({ theme, language }) => {
        const scenario = buildCanFdStressScenario({ withOverlap: false });
        return makeAutoOpenSession({
          capabilities: { appearance: theme, language },
          ...scenario,
          dbcChannels: [
            {
              clusterPath: '/Extract/PowertrainFdChannel',
              clusterShortName: 'PowertrainFdChannel',
              channelName: 'PowertrainFdChannel',
            },
          ],
          handlers: {
            preview_can_channel_removal: async ({ inputFp, reply }) =>
              reply(inputFp, {
                revision: 'remove-last-1',
                canApply: true,
                channelName: 'PowertrainFdChannel',
                clusterShortName: 'PowertrainFdChannel',
                clusterPath: '/Extract/PowertrainFdChannel',
                remainingChannels: 0,
                stats: {
                  channelName: 'PowertrainFdChannel',
                  clusterPath: '/Extract/PowertrainFdChannel',
                  removedFrames: 6,
                  removedSignals: 18,
                  removedSignalGroups: 1,
                  removedObjects: 34,
                  remainingChannels: 0,
                  changedFiles: 2,
                },
                removedPaths: ['/Extract/PowertrainFdChannel', '/Config/Can/CanController_0'],
                referenceImpacts: [],
                findings: [],
                preserved: {
                  otherChannels: [],
                  preservedModules: ['Dcm', 'Dem', 'Os', 'NvM'],
                  diagnosticFrames: [],
                },
                files: [
                  {
                    path: 'extract.arxml',
                    changed: true,
                    before:
                      '<CAN-CLUSTERS><CAN-CLUSTER>PowertrainFdChannel</CAN-CLUSTER></CAN-CLUSTERS>\n',
                    after: '<CAN-CLUSTERS/>\n',
                  },
                ],
              }),
          },
        });
      },
      navigate: async (page) => {
        await page.locator('.tool-rail .nav-rail-item').nth(1).click();
        await page.waitForSelector('[data-testid="comm-channel-tab-PowertrainFdChannel"]');
        await page
          .locator('[data-testid="comm-channel-tab-PowertrainFdChannel"]')
          .click({ button: 'right' });
        await page.waitForSelector('[data-testid="comm-channel-menu-remove-PowertrainFdChannel"]');
        await page.locator('[data-testid="comm-channel-menu-remove-PowertrainFdChannel"]').click();
        await page.waitForSelector('[data-testid="can-remove-zero-channel-hint"]');
      },
    },
  ];
}
