// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import {
  getCachedDefinitionFingerprint,
  hydrateCapabilities,
  hydrateIpcResult,
  hydrateIpcResultAsync,
  hydrateProjectProjection,
  hydrateProjectProjectionAsync,
  MissingDefinitionTemplatesError,
  pinCachedDefinitionTemplates,
  resetIpcHydrationCaches,
} from '../src/ipc/hydrateProjection';
import {
  buildCommunicationModel,
  indexProjection,
  indexProjectionAsync,
  parseDbcExtractMetadataFromArxml,
  parseDbcExtractMetadataFromArxmlAsync,
  shortDefName,
} from '../src/features/views/model';
import {
  getCachedProjectionBaseline,
  projectionBaseline,
  projectionBaselineAsync,
} from '../src/features/project/state';
import { fieldState, groupedObjectTree, objectMarks } from '../src/features/project/projectGroups';
import { analyzeFrameBitLayout } from '../src/features/views/bitLayout';
import { useEquivalentFieldDrafts } from '../src/features/views/useEquivalentFieldDrafts';

afterEach(() => {
  resetIpcHydrationCaches();
});

function makeCompactProjection(fieldCount = 620, options = {}) {
  const {
    definitionFingerprint = 'def-fp-1',
    omittedTemplates = false,
    withTemplates = !omittedTemplates,
  } = options;
  const objects = [
    { i: 'pkg-0', s: 0, n: 'Extract', k: 0 },
    { i: 'mod-com', p: 0, s: 0, n: 'Com', k: 1, d: 0 },
    { i: 'pdu-0', p: 1, s: 0, n: 'Pdu0', pa: '/Custom/Pdu0', k: 2, d: 1, ro: true, r: 0, lk: 0 },
  ];
  const fields = [];
  for (let i = 0; i < fieldCount; i += 1) {
    if (i === 0) {
      fields.push({
        i: `f-${i}`,
        o: 2,
        d: 0,
        v: '256',
        vk: 'string',
        pv: { kind: 'unconfirmed' },
        lk: 1,
      });
    } else if (i === 1) {
      fields.push({
        i: `f-${i}`,
        o: 2,
        d: 1,
        r: { t: 1 },
        pv: { kind: 'definitionDefault' },
      });
    } else if (i === 2) {
      fields.push({
        i: `f-${i}`,
        o: 2,
        d: 1,
        r: { a: true },
      });
    } else if (i === 3) {
      fields.push({
        i: `f-${i}`,
        o: 2,
        d: 1,
        r: { c: 'chg-9', p: '/Created/Target', k: 2, ne: true },
      });
    } else {
      fields.push({
        i: `f-${i}`,
        o: 2,
        d: 0,
        v: i % 2 === 0 ? String(i) : undefined,
      });
    }
  }
  return {
    release: 'R24-11',
    rulesVersion: '1',
    inputFingerprint: 'fp-compact',
    definitionFingerprint,
    projectPath: null,
    dirty: false,
    sources: [{ sourceId: 'src-0', path: 'com.arxml', readonly: false, sha256: 'sha-0' }],
    objects: [],
    fields: [],
    references: [],
    referenceTargetsByDefinition: {},
    parentInstanceDefinitions: {},
    definitionTemplates: withTemplates
      ? {
          '/AUTOSAR/EcucDefs/Com': {
            definitionId: '/AUTOSAR/EcucDefs/Com',
            shortName: 'Com',
            kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
            elementKind: 'ECUC-MODULE-DEF',
            lowerMultiplicity: 0,
            upperMultiplicity: 1,
            description: null,
          },
        }
      : {},
    validation: [],
    diagnostics: [],
    capabilities: [],
    compact: {
      kinds: ['AR-PACKAGE', 'ECUC-MODULE-CONFIGURATION-VALUES', 'ECUC-CONTAINER-VALUE'],
      definitionIds: [
        '/AUTOSAR/EcucDefs/Com',
        '/AUTOSAR/EcucDefs/Com/ComIPdu',
        '/AUTOSAR/EcucDefs/Com/ComIPdu/ComPduId',
        '/AUTOSAR/EcucDefs/Com/ComIPdu/ComPduRef',
      ],
      reasons: [{ key: 'backend.locked', params: {} }],
      locks: [
        { reason: 'readOnlySourceFile', editableHint: 'Make file writable' },
        { reason: 'unsafeXmlContext', editableHint: null },
      ],
      fieldDefinitions: [
        {
          d: 2,
          ek: 2,
          k: 'integer',
          lo: 0,
          hi: 1,
          e: ['ALPHA', 'BETA'],
          rd: [],
        },
        {
          d: 3,
          ek: 2,
          k: 'reference',
          lo: 0,
          hi: 1,
          rd: [1, 2],
        },
      ],
      objects,
      fields,
      extraReferences: [
        {
          objectId: 'mod-com',
          fieldId: 'f-extra',
          rawPath: '/Extra/Path',
          dest: 'ECUC-CONTAINER-VALUE',
          targetId: 'pdu-0',
          reason: null,
        },
      ],
      refTargets: [{ d: 3, t: [1, 2] }],
      extraRefTargets: {
        '/Extra/Def': [
          {
            targetId: 'ext-1',
            path: '/External/One',
            shortName: 'One',
            dest: 'EXTERNAL',
            definitionId: null,
          },
        ],
      },
      parentDefs: [{ o: 1, d: [1] }],
      definitionTemplatesOmitted: omittedTemplates,
    },
  };
}

describe('Issue #1327: compact projection hydration, async indexing, and DBC perf guards', () => {
  test('hydrateProjectProjection and hydrateProjectProjectionAsync produce identical monomorphic FieldDescriptors and lazy ref targets', async () => {
    const syncProj = hydrateProjectProjection(makeCompactProjection(620));
    const asyncProj = await hydrateProjectProjectionAsync(makeCompactProjection(620), {
      budgetMs: 2,
    });

    expect(syncProj.compact).toBeUndefined();
    expect(asyncProj.compact).toBeUndefined();
    expect(asyncProj.objects).toEqual(syncProj.objects);
    expect(asyncProj.fields).toEqual(syncProj.fields);
    expect(asyncProj.references).toEqual(syncProj.references);
    expect(asyncProj.parentInstanceDefinitions).toEqual(syncProj.parentInstanceDefinitions);

    // Derived vs explicit path override + object lock restoration
    expect(asyncProj.objects[0].path).toBe('/Extract');
    expect(asyncProj.objects[0].lock).toBeNull();
    expect(asyncProj.objects[1].path).toBe('/Extract/Com');
    expect(asyncProj.objects[2].path).toBe('/Custom/Pdu0');
    expect(asyncProj.objects[2].writable).toBe(false);
    expect(asyncProj.objects[2].reason).toEqual({ key: 'backend.locked', params: {} });
    expect(asyncProj.objects[2].lock).toEqual({
      reason: 'readOnlySourceFile',
      editableHint: 'Make file writable',
    });

    // Monomorphic plain own-property objects sharing immutable enumeration arrays + lock/provenance
    const f0 = asyncProj.fields[0];
    const f4 = asyncProj.fields[4];
    expect(Object.getPrototypeOf(f0)).toBe(Object.prototype);
    expect(Object.hasOwn(f0, 'current')).toBe(true);
    expect(Object.hasOwn(f0, 'definitionId')).toBe(true);
    expect(Object.hasOwn(f0, 'provenance')).toBe(true);
    expect(Object.hasOwn(f0, 'lock')).toBe(true);
    expect(f0.enumeration).toBe(f4.enumeration);
    expect(f0.current).toEqual({ state: 'explicit', value: { kind: 'string', lexeme: '256' } });
    expect(f0.provenance).toEqual({ kind: 'unconfirmed' });
    expect(f0.lock).toEqual({ reason: 'unsafeXmlContext', editableHint: null });
    expect(asyncProj.fields[1].provenance).toEqual({ kind: 'definitionDefault' });
    expect(asyncProj.fields[1].lock).toBeNull();
    expect(asyncProj.fields[2].provenance).toEqual({ kind: 'userExplicit' });
    expect(asyncProj.fields[5].current).toEqual({ state: 'absent' });
    expect(asyncProj.fields[5].provenance).toEqual({ kind: 'userExplicit' });

    // Reference states + reconstructed edges + extraReferences
    expect(asyncProj.fields[1].reference).toEqual({
      state: 'explicit',
      rawPath: '/Extract/Com',
      dest: 'ECUC-MODULE-CONFIGURATION-VALUES',
      target: { kind: 'existing', objectId: 'mod-com' },
    });
    expect(asyncProj.fields[2].reference).toEqual({ state: 'absent' });
    expect(asyncProj.fields[3].reference).toEqual({
      state: 'explicit',
      rawPath: '/Created/Target',
      dest: 'ECUC-CONTAINER-VALUE',
      target: { kind: 'created', changeId: 'chg-9' },
    });
    expect(asyncProj.references).toHaveLength(2);
    expect(asyncProj.references[1].fieldId).toBe('f-extra');

    // Lazy referenceTargetsByDefinition Proxy supports `in`, `Object.keys`, cached `get`, and extraRefTargets
    const targetsMap = asyncProj.referenceTargetsByDefinition;
    expect('/AUTOSAR/EcucDefs/Com/ComIPdu/ComPduRef' in targetsMap).toBe(true);
    expect('/Extra/Def' in targetsMap).toBe(true);
    expect(Object.keys(targetsMap)).toEqual([
      '/AUTOSAR/EcucDefs/Com/ComIPdu/ComPduRef',
      '/Extra/Def',
    ]);
    const list1 = targetsMap['/AUTOSAR/EcucDefs/Com/ComIPdu/ComPduRef'];
    const list2 = targetsMap['/AUTOSAR/EcucDefs/Com/ComIPdu/ComPduRef'];
    expect(list1).toBe(list2);
    expect(list1.map((t) => t.targetId)).toEqual(['mod-com', 'pdu-0']);
    expect(targetsMap['/Extra/Def'][0].targetId).toBe('ext-1');

    // Definition template cache hit on omittedTemplates + request-pinned survival across LRU eviction
    expect(getCachedDefinitionFingerprint()).toBe('def-fp-1');
    const pinnedDef1 = pinCachedDefinitionTemplates('def-fp-1');
    expect(pinnedDef1?.fingerprint).toBe('def-fp-1');
    const cachedHit = hydrateProjectProjection(
      makeCompactProjection(10, { definitionFingerprint: 'def-fp-1', omittedTemplates: true }),
    );
    expect(Object.keys(cachedHit.definitionTemplates)).toEqual(['/AUTOSAR/EcucDefs/Com']);

    for (let k = 2; k <= 10; k += 1) {
      hydrateProjectProjection(
        makeCompactProjection(5, { definitionFingerprint: `def-fp-${k}`, omittedTemplates: false }),
      );
    }
    // Without a request pin, evicted omitted templates MUST throw MissingDefinitionTemplatesError
    // instead of silently degrading to `{}` and MUST leave the compact payload un-mutated.
    const evictedSync = makeCompactProjection(5, {
      definitionFingerprint: 'def-fp-1',
      omittedTemplates: true,
    });
    expect(() => hydrateProjectProjection(evictedSync)).toThrow(MissingDefinitionTemplatesError);
    expect(evictedSync.compact).toBeDefined();
    expect(evictedSync.fields).toEqual([]);

    const evictedAsync = makeCompactProjection(620, {
      definitionFingerprint: 'def-fp-1',
      omittedTemplates: true,
    });
    await expect(hydrateProjectProjectionAsync(evictedAsync, { budgetMs: 2 })).rejects.toThrow(
      MissingDefinitionTemplatesError,
    );
    expect(evictedAsync.compact).toBeDefined();

    // With the request-level pin held before eviction, hydration succeeds losslessly and re-warms LRU.
    const pinnedHydrated = hydrateProjectProjection(
      makeCompactProjection(5, { definitionFingerprint: 'def-fp-1', omittedTemplates: true }),
      { pinnedTemplates: pinnedDef1 },
    );
    expect(Object.keys(pinnedHydrated.definitionTemplates)).toEqual(['/AUTOSAR/EcucDefs/Com']);

    // Cancelled async hydration leaves projection un-mutated
    const cancelTarget = makeCompactProjection(620);
    await hydrateProjectProjectionAsync(cancelTarget, {
      budgetMs: 2,
      isCancelled: () => true,
    });
    expect(cancelTarget.compact).toBeDefined();
    expect(cancelTarget.fields).toEqual([]);
  });

  test('hydrateCapabilities preserves cached ruleCoverage across empty follow-up capabilities and hydrateIpcResultAsync handles nested projections', async () => {
    const coverage = [
      { ruleId: 'R-001', scope: 'definition', subjects: ['Com'], supported: true, reason: null },
    ];
    hydrateCapabilities({
      ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'rules-sha-1' },
      ruleCoverage: coverage,
    });
    const stripped = hydrateCapabilities({
      ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'rules-sha-1' },
      ruleCoverage: [],
    });
    expect(stripped.ruleCoverage).toBe(coverage);

    const nestedReply = await hydrateIpcResultAsync('apply_dbc_delta_update', {
      capabilities: {
        ruleSetIdentity: { release: 'R24-11', rulesVersion: '1', sha256: 'rules-sha-1' },
        ruleCoverage: [],
      },
      value: {
        projection: makeCompactProjection(600),
      },
    });
    expect(nestedReply.capabilities.ruleCoverage).toBe(coverage);
    expect(nestedReply.value.projection.compact).toBeUndefined();
    expect(nestedReply.value.projection.fields).toHaveLength(600);

    const syncReply = hydrateIpcResult('project_projection', {
      value: makeCompactProjection(12),
    });
    expect(syncReply.value.fields).toHaveLength(12);
  });

  test('indexProjectionAsync and projectionBaselineAsync match sync implementations and populate WeakMap caches', async () => {
    const projA = hydrateProjectProjection(makeCompactProjection(620));
    const projB = hydrateProjectProjection(makeCompactProjection(620));

    const syncIdx = indexProjection(projA);
    const asyncIdx = await indexProjectionAsync(projB, { budgetMs: 2 });
    expect(indexProjection(projB)).toBe(asyncIdx);
    expect(asyncIdx.byFieldId.size).toBe(syncIdx.byFieldId.size);
    expect(asyncIdx.objectByPath.get('/Custom/Pdu0')?.objectId).toBe('pdu-0');
    expect(asyncIdx.referencesByObject.get('pdu-0')?.get('ComPduRef')).toEqual(['mod-com']);
    expect(asyncIdx.referencesByNodeId.get('pdu-0')).toHaveLength(2);
    expect(shortDefName('/AUTOSAR/EcucDefs/Com#ComIPdu')).toBe('ComIPdu');
    expect(shortDefName('/AUTOSAR/EcucDefs/Com/ComSignal')).toBe('ComSignal');
    expect(shortDefName('BareName')).toBe('BareName');

    const syncBase = projectionBaseline(projA).savedValues;
    const asyncBase = await projectionBaselineAsync(projB, { budgetMs: 2 });
    expect(asyncBase).toEqual(syncBase);
    expect(getCachedProjectionBaseline(projB)).toBe(asyncBase);
    expect(projectionBaseline(projB).savedValues).toBe(asyncBase);

    const dirtyProj = { ...projB, dirty: true };
    expect(await projectionBaselineAsync(dirtyProj)).toBeNull();
    expect(projectionBaseline(dirtyProj)).toEqual({});
  });

  test('fieldState distinguishes absent vs explicit empty references/values and prevents delimiter collisions across sync and async baselines', async () => {
    const refNull = { current: { state: 'absent' }, reference: null };
    const refAbsent = { current: { state: 'absent' }, reference: { state: 'absent' } };
    const refExplicitEmpty = {
      current: { state: 'absent' },
      reference: { state: 'explicit', rawPath: '', dest: 'ECUC-CONTAINER-VALUE', target: null },
    };
    const refExplicitTagLike = {
      current: { state: 'absent' },
      reference: { state: 'explicit', rawPath: 'R', dest: 'ECUC-CONTAINER-VALUE', target: null },
    };
    const valExplicitEmpty = {
      current: { state: 'explicit', value: { kind: 'string', lexeme: '' } },
      reference: null,
    };
    const valDelimiterA = {
      current: { state: 'explicit', value: { kind: 'string', lexeme: 'a|X:0:' } },
      reference: null,
    };
    const valDelimiterB = {
      current: { state: 'explicit', value: { kind: 'string', lexeme: 'a' } },
      reference: { state: 'explicit', rawPath: '', dest: 'ECUC-CONTAINER-VALUE', target: null },
    };

    const states = [
      fieldState(refNull),
      fieldState(refAbsent),
      fieldState(refExplicitEmpty),
      fieldState(refExplicitTagLike),
      fieldState(valExplicitEmpty),
      fieldState(valDelimiterA),
      fieldState(valDelimiterB),
    ];
    expect(new Set(states).size).toBe(states.length);

    // Sync vs async baseline parity over 520+ fields containing all collision edge cases.
    const makeBaselineProj = () => {
      const fields = [
        { fieldId: 'f-ref-null', objectId: 'obj-1', ...refNull },
        { fieldId: 'f-ref-absent', objectId: 'obj-1', ...refAbsent },
        { fieldId: 'f-ref-empty', objectId: 'obj-1', ...refExplicitEmpty },
        { fieldId: 'f-val-empty', objectId: 'obj-1', ...valExplicitEmpty },
        { fieldId: 'f-delim-a', objectId: 'obj-1', ...valDelimiterA },
        { fieldId: 'f-delim-b', objectId: 'obj-1', ...valDelimiterB },
      ];
      for (let i = 0; i < 520; i += 1) {
        fields.push({
          fieldId: `f-pad-${i}`,
          objectId: 'obj-1',
          current: { state: 'explicit', value: { kind: 'integer', lexeme: String(i) } },
          reference: null,
        });
      }
      return { dirty: false, objects: [], fields };
    };
    const syncSaved = projectionBaseline(makeBaselineProj()).savedValues;
    const asyncSaved = await projectionBaselineAsync(makeBaselineProj(), { budgetMs: 2 });
    expect(asyncSaved).toEqual(syncSaved);

    // Transitioning a field from absent reference to explicit empty reference MUST mark object modified.
    const objects = [
      {
        objectId: 'obj-1',
        parentId: null,
        path: '/Com',
        shortName: 'Com',
        kind: 'ECUC-MODULE-CONFIGURATION-VALUES',
        definitionId: '/AUTOSAR/EcucDefs/Com',
      },
    ];
    const tree = groupedObjectTree(objects);
    const saved = { 'f-ref': fieldState(refAbsent) };
    const marks = objectMarks(tree, {
      objects,
      fields: [{ fieldId: 'f-ref', objectId: 'obj-1', ...refExplicitEmpty }],
      diagnostics: [],
      integrationIssues: [],
      saved,
      changes: [],
    });
    expect(marks.get('obj-1')?.modified).toBe(true);
  });

  test('parseDbcExtractMetadataFromArxmlAsync matches sync single-pass scanner and honors cancellation', async () => {
    const sigBlocks = [];
    for (let i = 0; i < 40; i += 1) {
      sigBlocks.push(`
        <I-SIGNAL>
          <SHORT-NAME>Sig_${i}Signal</SHORT-NAME>
          <ADMIN-DATA>
            <SDGS>
              <SDG GID="DbcSource">
                <SD GID="factor">0.5</SD>
                <SD GID="offset">-40</SD>
                <SD GID="min">-40</SD>
                <SD GID="max">215</SD>
                <SD GID="unit">degC</SD>
                <SD GID="comment">Temp &amp; Pressure &lt;${i}&gt;</SD>
                <SD GID="valueTable">[{"value":1,"description":"Active"},{"value":0,"description":"Idle"}]</SD>
              </SDG>
            </SDGS>
          </ADMIN-DATA>
        </I-SIGNAL>`);
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<AUTOSAR>
  <AR-PACKAGES>
    <AR-PACKAGE><SHORT-NAME>Signals</SHORT-NAME><ELEMENTS>${sigBlocks.join('')}</ELEMENTS></AR-PACKAGE>
    <AR-PACKAGE><SHORT-NAME>Frames</SHORT-NAME><ELEMENTS>
      <CAN-FRAME>
        <SHORT-NAME>BmsStatusFrame</SHORT-NAME>
        <ADMIN-DATA>
          <SDGS>
            <SDG GID="DbcSource">
              <SD GID="messageName">BmsStatus</SD>
              <SD GID="comment">Main BMS status</SD>
            </SDG>
          </SDGS>
        </ADMIN-DATA>
      </CAN-FRAME>
    </ELEMENTS></AR-PACKAGE>
  </AR-PACKAGES>
</AUTOSAR>`;

    const syncRes = parseDbcExtractMetadataFromArxml(xml);
    const asyncRes = await parseDbcExtractMetadataFromArxmlAsync(xml, { budgetMs: 1 });

    expect(asyncRes.signals.get('Sig_7')).toEqual(syncRes.signals.get('Sig_7'));
    expect(asyncRes.signals.get('/Signals/Sig_7Signal')).toEqual(
      syncRes.signals.get('/Signals/Sig_7Signal'),
    );
    expect(asyncRes.signals.get('Sig_7')?.comment).toBe('Temp & Pressure <7>');
    expect(asyncRes.signals.get('Sig_7')?.unit).toBe('degC');
    expect(asyncRes.signals.get('Sig_7')?.factor).toBe('0.5');
    expect(asyncRes.signals.get('Sig_7')?.offset).toBe('-40');
    expect(asyncRes.signals.get('Sig_7')?.valueDescriptions).toEqual([
      { value: 0, description: 'Idle' },
      { value: 1, description: 'Active' },
    ]);
    expect(asyncRes.frames.get('BmsStatus')?.comment).toBe('Main BMS status');
    expect(asyncRes.frames.get('BmsStatusPdu')?.comment).toBe('Main BMS status');

    const cancelled = await parseDbcExtractMetadataFromArxmlAsync(xml, {
      budgetMs: 1,
      isCancelled: () => true,
    });
    expect(cancelled.signals.size).toBe(0);
    expect(cancelled.frames.size).toBe(0);

    const malformed = await parseDbcExtractMetadataFromArxmlAsync('<AUTOSAR><BROKEN></AUTOSAR>');
    expect(malformed.signals.size).toBe(0);
    expect(malformed.frames.size).toBe(0);
  });

  test('analyzeFrameBitLayout fast-path preserves exact lazy bitMap, emptyBytes, overlaps, and overflows', () => {
    const clean = analyzeFrameBitLayout(8, [
      { id: 's1', name: 'IntelSig', startBit: 0, bitLength: 8, endian: 'Intel' },
      { id: 's2', name: 'MotoSig', startBit: 23, bitLength: 16, endian: 'Motorola' },
      { id: 's3', name: 'OpaqueSig', startBit: 40, bitLength: 8, endian: 'Opaque' },
    ]);
    expect(clean.overlaps).toEqual([]);
    expect(clean.overflows).toEqual([]);
    expect(clean.bitMap.get(0)?.[0].signal.id).toBe('s1');
    expect(clean.bitMap.get(23)?.[0].meta.isMsb).toBe(true);
    expect(clean.bitMap.get(40)?.[0].signal.id).toBe('s3');
    expect([...clean.emptyBytes]).toEqual([1, 4, 6, 7]);

    const conflicted = analyzeFrameBitLayout(2, [
      { id: 'a', name: 'A', startBit: 0, bitLength: 8, endian: 'Intel' },
      { id: 'b', name: 'B', startBit: 4, bitLength: 8, endian: 'Intel' },
      { id: 'c', name: 'C', startBit: 12, bitLength: 8, endian: 'Intel' },
    ]);
    expect(conflicted.overlaps).toHaveLength(1);
    expect(conflicted.overlaps[0].bits).toEqual([4, 5, 6, 7]);
    expect(conflicted.overflows).toHaveLength(1);
    expect(conflicted.overflows[0].signal.id).toBe('c');
    expect(conflicted.overflows[0].outCount).toBe(4);
  });

  test('buildCommunicationModel reuses cache across empty marks Maps and useEquivalentFieldDrafts keeps stable identity', () => {
    const proj = hydrateProjectProjection(makeCompactProjection(10));
    const base = projectionBaseline(proj).savedValues;
    const model1 = buildCommunicationModel(proj, null, [], new Map(), base);
    const model2 = buildCommunicationModel(proj, null, [], new Map(), base);
    expect(model2).toBe(model1);

    const { result, rerender } = renderHook(() => useEquivalentFieldDrafts());
    const initialHandle = result.current;
    rerender();
    expect(result.current).toBe(initialHandle);

    act(() => {
      result.current.clear('non-existent');
    });
    expect(result.current).toBe(initialHandle);
  });
});
