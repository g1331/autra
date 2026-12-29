export function makeObj(objectId, parentId, path, shortName, definitionId, isModule = false) {
  return {
    objectId,
    parentId,
    sourceId: 's1',
    path,
    shortName,
    kind: isModule ? 'ECUC-MODULE-CONFIGURATION-VALUES' : 'ECUC-CONTAINER-VALUE',
    definitionId,
    writable: true,
    reason: null,
  };
}

export function makeField(fieldId, objectId, definitionId, kind, value, extra = {}) {
  return {
    fieldId,
    objectId,
    definitionId,
    elementKind:
      kind === 'enumeration' || kind === 'string'
        ? 'ECUC-TEXTUAL-PARAM-VALUE'
        : 'ECUC-NUMERICAL-PARAM-VALUE',
    kind,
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
    current:
      value === undefined
        ? { state: 'absent' }
        : { state: 'explicit', value: { kind, lexeme: String(value) } },
    reference: null,
    linkedEdit: null,
    ...extra,
  };
}

export function makeRef(fieldId, objectId, definitionId, targetPath, targetObjectId = null) {
  return {
    fieldId,
    objectId,
    definitionId,
    elementKind: 'ECUC-REFERENCE-VALUE',
    kind: 'reference',
    lowerMultiplicity: 0,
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
    current: targetPath
      ? { state: 'explicit', value: { kind: 'reference', lexeme: targetPath } }
      : { state: 'absent' },
    reference: targetPath
      ? {
          state: 'explicit',
          rawPath: targetPath,
          dest: 'ECUC-CONTAINER-VALUE',
          target: targetObjectId ? { kind: 'existing', objectId: targetObjectId } : null,
        }
      : null,
    linkedEdit: null,
  };
}
