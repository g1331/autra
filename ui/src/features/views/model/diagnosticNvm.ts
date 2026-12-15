import type {
  ConfigurationChange,
  FieldDescriptor,
  ObjectProjection,
  ProjectProjection,
} from '../../../ipc/types';
import { parseNonNegativeInt } from '../bitLayout';
import type { DiagnosticDemModel } from './diagnosticDem';
import { effectiveFieldLexeme, findStagedChange, getField, shortDefName } from './shared';
import type { FieldLookup, PlanDescription } from './shared';

export type DiagnosticNvmBlockView = {
  id: string;
  objectId: string;
  path: string;
  blockId: number | null;
  name: string;
  isDemPrimary: boolean;
  consumerLabel: string;
  managementType: string;
  managementTypeField: FieldDescriptor | null;
  nvBlockNumField: FieldDescriptor | null;
  baseNumber: number | null;
  slotA: number | null;
  slotB: number | null;
  redundantConflict: boolean;
  crcType: string;
  crcTypeField: FieldDescriptor | null;
  crcBytes: number;
  length: number | null;
  lengthField: FieldDescriptor | null;
  demLengthMismatch: boolean;
  romDefaultHex: string;
  romDefaultField: FieldDescriptor | null;
  romDefaultError: 'odd_or_invalid' | 'length_mismatch' | 'dem_nonzero' | null;
  staged: boolean;
};

export type DiagnosticNvmModel = {
  available: boolean;
  nvmObjectId: string | null;
  feeObjectId: string | null;
  compiledConfigId: string;
  compiledConfigIdField: FieldDescriptor | null;
  datasetSelectionBits: number;
  datasetSelectionBitsField: FieldDescriptor | null;
  totalBytes: number;
  blocks: DiagnosticNvmBlockView[];
};

export function buildDiagnosticNvm(
  projection: ProjectProjection,
  lookup: FieldLookup,
  changes: readonly ConfigurationChange[],
  plan: PlanDescription | null,
  modules: { nvmModule: ObjectProjection | undefined; feeModule: ObjectProjection | undefined },
  dem: DiagnosticDemModel,
): DiagnosticNvmModel {
  const { nvmModule, feeModule } = modules;

  let compiledConfigIdField: FieldDescriptor | null = null;
  let datasetSelectionBitsField: FieldDescriptor | null = null;
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'NvMCommon') continue;
    compiledConfigIdField =
      compiledConfigIdField ?? getField(lookup, obj.objectId, 'NvMCompiledConfigId');
    datasetSelectionBitsField =
      datasetSelectionBitsField ?? getField(lookup, obj.objectId, 'NvMDatasetSelectionBits');
  }
  const compiledConfigIdRaw =
    effectiveFieldLexeme(compiledConfigIdField, changes) ||
    (plan?.persistence ? String(plan.persistence.configurationId) : '');
  const datasetSelectionBits =
    parseNonNegativeInt(effectiveFieldLexeme(datasetSelectionBitsField, changes)) ?? 0;

  const nvmBlocks: DiagnosticNvmBlockView[] = [];
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'NvMBlockDescriptor') continue;
    const blockId = parseNonNegativeInt(
      effectiveFieldLexeme(getField(lookup, obj.objectId, 'NvMNvramBlockIdentifier'), changes),
    );
    const baseNumber = parseNonNegativeInt(
      effectiveFieldLexeme(getField(lookup, obj.objectId, 'NvMNvBlockBaseNumber'), changes),
    );
    const managementTypeField = getField(lookup, obj.objectId, 'NvMBlockManagementType');
    const nvBlockNumField = getField(lookup, obj.objectId, 'NvMNvBlockNum');
    const managementType = effectiveFieldLexeme(managementTypeField, changes) || 'NVM_BLOCK_NATIVE';
    const isRedundant = managementType === 'NVM_BLOCK_REDUNDANT';
    const crcTypeField = getField(lookup, obj.objectId, 'NvMBlockCrcType');
    const crcType = effectiveFieldLexeme(crcTypeField, changes) || 'NVM_CRC16';
    const crcBytes = crcType === 'NVM_CRC8' ? 1 : crcType === 'NVM_CRC32' ? 4 : 2;
    const lengthField = getField(lookup, obj.objectId, 'NvMNvBlockLength');
    const length = parseNonNegativeInt(effectiveFieldLexeme(lengthField, changes));
    const romDefaultField = getField(lookup, obj.objectId, 'AutraNvMRomDefaultHex');
    const romDefaultHex = effectiveFieldLexeme(romDefaultField, changes).trim();

    const isDemPrimary =
      obj.objectId === dem.nvmBlockObjectId ||
      (blockId !== null && dem.nvmBlockId !== null && blockId === dem.nvmBlockId);
    const expectedDemBytes = dem.expectedNvmBytes || dem.events.length * 2;
    const demLengthMismatch =
      isDemPrimary && dem.events.length > 0 && length !== null && length !== expectedDemBytes;

    const slotA = baseNumber !== null ? baseNumber << datasetSelectionBits : null;
    const slotB = isRedundant && slotA !== null ? slotA + 1 : null;
    const redundantConflict = isRedundant && datasetSelectionBits === 0;

    let romDefaultError: DiagnosticNvmBlockView['romDefaultError'] = null;
    if (romDefaultHex) {
      if (romDefaultHex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(romDefaultHex)) {
        romDefaultError = 'odd_or_invalid';
      } else if (length !== null && romDefaultHex.length !== length * 2) {
        romDefaultError = 'length_mismatch';
      } else if (isDemPrimary && !/^0+$/.test(romDefaultHex)) {
        romDefaultError = 'dem_nonzero';
      }
    } else if (length !== null && length > 0 && romDefaultField) {
      romDefaultError = 'length_mismatch';
    }

    const staged = [
      managementTypeField,
      nvBlockNumField,
      crcTypeField,
      lengthField,
      romDefaultField,
    ].some((f) => Boolean(f && findStagedChange(changes, f.fieldId)));
    nvmBlocks.push({
      id: obj.objectId,
      objectId: obj.objectId,
      path: obj.path,
      blockId,
      name: obj.shortName,
      isDemPrimary,
      consumerLabel: isDemPrimary ? 'Dem' : 'App / DID',
      managementType,
      managementTypeField,
      nvBlockNumField,
      baseNumber,
      slotA,
      slotB,
      redundantConflict,
      crcType,
      crcTypeField,
      crcBytes,
      length,
      lengthField,
      demLengthMismatch,
      romDefaultHex,
      romDefaultField,
      romDefaultError,
      staged,
    });
  }
  nvmBlocks.sort((a, b) => (a.blockId ?? 9999) - (b.blockId ?? 9999));

  const nvmAvailable = Boolean(nvmModule || feeModule || plan?.persistence || nvmBlocks.length);
  return {
    available: nvmAvailable,
    nvmObjectId: nvmModule?.objectId ?? null,
    feeObjectId: feeModule?.objectId ?? null,
    compiledConfigId: compiledConfigIdRaw || '—',
    compiledConfigIdField,
    datasetSelectionBits,
    datasetSelectionBitsField,
    totalBytes: nvmBlocks.reduce((sum, blk) => sum + (blk.length ?? 0), 0),
    blocks: nvmBlocks,
  };
}
