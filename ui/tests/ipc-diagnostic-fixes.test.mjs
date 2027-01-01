import { describe, expect, test, vi } from 'vitest';
import { planDiagnosticFixes } from '../src/ipc';
import {
  hydrateProjectProjection,
  hydrateProjectProjectionAsync,
  resetIpcHydrationCaches,
} from '../src/ipc/hydrateProjection';
import { isSilentOperationCommand, shouldRecordOperationLog } from '../src/app/operationLog';
import { shellResources } from '../src/i18n/shell';

describe('diagnostic fix IPC contract and compact projection fidelity', () => {
  test('planDiagnosticFixes wires selections through WorkbenchCall and stays silent on success', async () => {
    const preview = {
      changeSet: {
        workspaceEpoch: 'epoch-1',
        inputFingerprint: 'inst:7',
        definitionFingerprint: 'def-1',
        changes: [],
      },
      changePreview: {
        changeRevision: '',
        inputFingerprint: 'inst:7',
        definitionFingerprint: 'def-1',
        impacts: [],
        diagnostics: [],
      },
      skipped: [
        {
          selection: { diagnosticId: '2.0.abc', actionId: null },
          reason: 'choiceRequired',
          message: 'Select a literal',
        },
      ],
    };
    const call = vi.fn().mockResolvedValue(preview);
    const selections = [{ diagnosticId: '2.0.abc', actionId: null }];

    const result = await planDiagnosticFixes(call, selections);

    expect(call).toHaveBeenCalledWith('plan_diagnostic_fixes', { selections });
    expect(result).toEqual(preview);
    expect(isSilentOperationCommand('plan_diagnostic_fixes')).toBe(true);
    expect(shouldRecordOperationLog('plan_diagnostic_fixes', 'done')).toBe(false);
    expect(shouldRecordOperationLog('plan_diagnostic_fixes', 'failed')).toBe(true);
    expect(shellResources['zh-CN']['shell.ipc.plan_diagnostic_fixes']).toBeTruthy();
    expect(shellResources.en['shell.ipc.plan_diagnostic_fixes']).toBeTruthy();
  });

  test('compact sync and async hydration preserve diagnostic remediations and source roleHint', async () => {
    const diagnostic = {
      diagnosticId: '2.0.digest',
      remediations: [
        {
          actionId: 'act-auto',
          kind: 'autoSafe',
          preferred: true,
          changes: [
            {
              op: 'set-value',
              changeId: 'act-auto',
              field: { kind: 'existing', fieldId: 'f-0' },
              expected: { state: 'absent' },
              value: { state: 'explicit', value: { kind: 'boolean', lexeme: 'false' } },
            },
          ],
          rationale: 'Use default false',
        },
        {
          actionId: 'act-choice',
          kind: 'guidedChoice',
          preferred: false,
          changes: [
            {
              op: 'set-value',
              changeId: 'act-choice',
              field: { kind: 'existing', fieldId: 'f-0' },
              expected: { state: 'absent' },
              value: { state: 'explicit', value: { kind: 'enumeration', lexeme: 'FULL' } },
            },
          ],
          rationale: 'Choose FULL',
        },
      ],
      scope: 'definition',
      ruleId: 'AUTOSAR.ECUC.VALUE_RANGE',
      severity: 'error',
      code: 'VALUE_RANGE',
      message: 'Invalid value',
      remedy: 'Choose a valid value',
      file: 'ecu.arxml',
      path: '/Root',
      sourceId: 'src-rw',
      objectId: 'obj-0',
      fieldId: 'f-0',
      witness: null,
    };

    const makeCompact = (fieldCount) => ({
      workspaceEpoch: 'epoch-1',
      inputFingerprint: 'inst:1',
      ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'sha' },
      definitionFingerprint: 'def-fp-1',
      release: 'R24-11',
      profile: 'standard-ecu',
      projectPath: null,
      sources: [
        {
          sourceId: 'src-rw',
          path: 'ecu.arxml',
          readonly: false,
          sha256: 'aaa',
          roleHint: 'source',
        },
        {
          sourceId: 'src-ro',
          path: 'external-mcal.arxml',
          readonly: true,
          sha256: 'bbb',
          roleHint: 'external-mcal',
        },
      ],
      objects: [],
      fields: [],
      references: [],
      referenceCandidates: [],
      referenceTargetsByDefinition: {},
      instanceDefinitions: [],
      definitionTemplates: {},
      parentInstanceDefinitions: {},
      extensionDefinitions: [],
      diagnostics: [diagnostic],
      validation: [
        {
          scope: 'definition',
          status: 'failed',
          coverage: [],
          diagnostics: [diagnostic],
        },
      ],
      capabilities: [],
      acceptedExtensionDefinitions: [],
      dirty: false,
      compact: {
        kinds: ['AR-PACKAGE', 'ECUC-BOOLEAN-PARAM-DEF'],
        definitionIds: ['/AUTOSAR/EcucDefs/Can/CanGeneral/CanDevErrorDetect'],
        reasons: [],
        locks: [],
        fieldDefinitions: [{ d: 0, ek: 1, k: 'boolean', lo: 1, hi: 1 }],
        objects: [{ i: 'obj-0', s: 0, n: 'Root', k: 0 }],
        fields: Array.from({ length: fieldCount }, (_, i) => ({
          i: `f-${i}`,
          o: 0,
          d: 0,
        })),
      },
    });

    resetIpcHydrationCaches();
    const syncHydrated = hydrateProjectProjection(makeCompact(2));
    expect(syncHydrated.sources[1]).toMatchObject({ readonly: true, roleHint: 'external-mcal' });
    expect(syncHydrated.diagnostics[0]).toEqual(diagnostic);
    expect(syncHydrated.validation[0].diagnostics[0]).toEqual(diagnostic);

    resetIpcHydrationCaches();
    const asyncHydrated = await hydrateProjectProjectionAsync(makeCompact(520), { budgetMs: 2 });
    expect(asyncHydrated.sources[1]).toMatchObject({ readonly: true, roleHint: 'external-mcal' });
    expect(asyncHydrated.diagnostics[0]).toEqual(diagnostic);
    expect(asyncHydrated.validation[0].diagnostics[0]).toEqual(diagnostic);
  });
});
