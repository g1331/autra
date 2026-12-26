import type {
  ConfigurationChange,
  FieldDescriptor,
  IntegrationInspection,
  ProjectProjection,
} from '../../../ipc/types';
import type { DiagFocusTab } from '../../../app/shellState';
import { moduleName } from '../../project/projectGroups';
import { formatHexIdentifier, parseNonNegativeInt } from '../bitLayout';
import { buildDiagnosticDem } from './diagnosticDem';
import type { DiagnosticDemModel } from './diagnosticDem';
import { buildDiagnosticDids } from './diagnosticDids';
import type { DiagnosticDidView } from './diagnosticDids';
import { buildDiagnosticNvm } from './diagnosticNvm';
import type { DiagnosticNvmModel } from './diagnosticNvm';
import {
  effectiveFieldLexeme,
  findStagedChange,
  formatSecondsOrMs,
  getField,
  indexProjection,
  sameArrayOrBothEmpty,
  shortDefName,
} from './shared';

export type DiagnosticServiceChip = {
  sid: number;
  hex: string;
  labelKey: string;
  enabled: boolean;
  targetTab: DiagFocusTab;
};

export type DiagnosticSessionOption = {
  objectId: string;
  path: string;
  name: string;
  level: number | null;
  label: string;
  shortLabel: string;
};

export type DiagnosticDspDataOption = {
  objectId: string;
  path: string;
  name: string;
  byteSize: number | null;
};

export type DiagnosticSecurityRowView = {
  id: string;
  objectId: string;
  path: string;
  level: number;
  seedSubFnHex: string;
  keySubFnHex: string;
  name: string;
  seedSize: number | null;
  seedSizeField: FieldDescriptor | null;
  keySize: number | null;
  keySizeField: FieldDescriptor | null;
  maxAttempts: number | null;
  maxAttemptsField: FieldDescriptor | null;
  attemptCounterEnabled: boolean;
  delaySeconds: string;
  delayField: FieldDescriptor | null;
  bootDelaySeconds: string;
  bootDelayField: FieldDescriptor | null;
  usePort: string;
  callbackSummary: string;
  staged: boolean;
};

export type DiagnosticRoutineView = {
  id: string;
  objectId: string;
  path: string;
  hexDisplay: string;
  rawIdentifier: string;
  identifierField: FieldDescriptor | null;
  name: string;
  supportsStart: boolean;
  supportsStop: boolean;
  supportsResults: boolean;
  sessionsText: string;
  securityText: string;
  maxRequestBytes: number;
  maxResponseBytes: number;
  exceedsBuffer: boolean;
  staged: boolean;
};

export type DiagnosticParamItem = {
  id: string;
  labelKey: string;
  displayValue: string;
  rawValue: string;
  unit?: string;
  isHex?: boolean;
  minHexDigits?: number;
  field: FieldDescriptor | null;
  staged: boolean;
};

export type DiagnosticsModel = {
  available: boolean;
  dcmObjectId: string | null;
  canTpObjectId: string | null;
  params: DiagnosticParamItem[];
  services: DiagnosticServiceChip[];
  enabledServiceCount: number;
  sessions: DiagnosticSessionOption[];
  dspDataOptions: DiagnosticDspDataOption[];
  dids: DiagnosticDidView[];
  securityResetOnTimeoutField: FieldDescriptor | null;
  securityResetOnTimeout: boolean;
  securityRows: DiagnosticSecurityRowView[];
  routines: DiagnosticRoutineView[];
  dem: DiagnosticDemModel;
  nvm: DiagnosticNvmModel;
  bufferBytes: number | null;
  addressingSummary: string;
};

const CANONICAL_UDS_SERVICES: {
  sid: number;
  hex: string;
  labelKey: string;
  targetTab: DiagFocusTab;
}[] = [
  { sid: 0x10, hex: '0x10', labelKey: 'editor.diag.svcSession', targetTab: 'did' },
  { sid: 0x3e, hex: '0x3E', labelKey: 'editor.diag.svcTesterPresent', targetTab: 'did' },
  { sid: 0x22, hex: '0x22', labelKey: 'editor.diag.svcReadDid', targetTab: 'did' },
  { sid: 0x2e, hex: '0x2E', labelKey: 'editor.diag.svcWriteDid', targetTab: 'did' },
  { sid: 0x27, hex: '0x27', labelKey: 'editor.diag.svcSecurity', targetTab: 'security' },
  { sid: 0x31, hex: '0x31', labelKey: 'editor.diag.svcRoutine', targetTab: 'security' },
  { sid: 0x19, hex: '0x19', labelKey: 'editor.diag.svcReadDtc', targetTab: 'dem' },
  { sid: 0x14, hex: '0x14', labelKey: 'editor.diag.svcClearDtc', targetTab: 'dem' },
  { sid: 0x85, hex: '0x85', labelKey: 'editor.diag.svcControlDtc', targetTab: 'dem' },
];

type DiagCacheEntry = {
  inspection: IntegrationInspection | null;
  changes: readonly ConfigurationChange[];
  result: DiagnosticsModel;
};

const diagnosticsModelCache = new WeakMap<ProjectProjection, DiagCacheEntry>();

export function buildDiagnosticsModel(
  projection: ProjectProjection | null,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
): DiagnosticsModel {
  const emptyDem: DiagnosticDemModel = {
    available: false,
    hasConfigSet: false,
    moduleObjectId: null,
    statusMaskHex: '—',
    maxPrimaryEntries: null,
    dtcCount: 0,
    cyclesSummary: '—',
    conditionsSummary: '—',
    cycles: [],
    enableGroups: [],
    nvmBlockId: null,
    nvmBlockName: null,
    nvmBlockObjectId: null,
    nvmBlockLength: null,
    expectedNvmBytes: 0,
    snapshotServiceEnabled: false,
    events: [],
  };
  const emptyNvm: DiagnosticNvmModel = {
    available: false,
    nvmObjectId: null,
    feeObjectId: null,
    compiledConfigId: '—',
    compiledConfigIdField: null,
    datasetSelectionBits: 0,
    datasetSelectionBitsField: null,
    totalBytes: 0,
    blocks: [],
  };
  if (!projection) {
    return {
      available: false,
      dcmObjectId: null,
      canTpObjectId: null,
      params: [],
      services: CANONICAL_UDS_SERVICES.map((svc) => ({ ...svc, enabled: false })),
      enabledServiceCount: 0,
      sessions: [],
      dspDataOptions: [],
      dids: [],
      securityResetOnTimeoutField: null,
      securityResetOnTimeout: false,
      securityRows: [],
      routines: [],
      dem: emptyDem,
      nvm: emptyNvm,
      bufferBytes: null,
      addressingSummary: '11-bit Classical DoCAN',
    };
  }
  const cached = diagnosticsModelCache.get(projection);
  if (cached && cached.inspection === inspection && sameArrayOrBothEmpty(cached.changes, changes)) {
    return cached.result;
  }
  const result = computeDiagnosticsModel(projection, inspection, changes);
  diagnosticsModelCache.set(projection, { inspection, changes, result });
  return result;
}

function computeDiagnosticsModel(
  projection: ProjectProjection,
  inspection: IntegrationInspection | null,
  changes: readonly ConfigurationChange[],
): DiagnosticsModel {
  const lookup = indexProjection(projection);
  const plan = inspection?.description ?? null;
  const transport = plan?.diagnosticTransport ?? null;
  const diag = plan?.diagnostic ?? null;

  const findModule = (name: string) =>
    projection.objects.find(
      (obj) =>
        obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
        (moduleName(obj) === name || obj.shortName === name),
    );
  const dcmModule = findModule('Dcm');
  const canTpModule = findModule('CanTp');
  const demModule = findModule('Dem');
  const nvmModule = findModule('NvM');
  const feeModule = findModule('Fee');

  // Locate real DoCAN ECUC fields and enabled DcmDsdService entries
  let reqIdField: FieldDescriptor | null = null;
  let respIdField: FieldDescriptor | null = null;
  let nAsField: FieldDescriptor | null = null;
  let nBsField: FieldDescriptor | null = null;
  let nCrField: FieldDescriptor | null = null;
  let p2Field: FieldDescriptor | null = null;
  let bufferField: FieldDescriptor | null = null;
  let securityResetOnTimeoutField: FieldDescriptor | null = null;

  const configuredServiceIds = new Set<number>();
  let hasServiceTableEntries = false;

  for (const obj of projection.objects) {
    const defTail = shortDefName(obj.definitionId);
    if (defTail === 'CanIfRxPduCfg') {
      const ul = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'CanIfRxPduUserRxIndicationUL'),
        changes,
      );
      if (ul.toUpperCase() === 'CAN_TP' || (transport && obj.path === transport.rxNpdu)) {
        reqIdField = reqIdField ?? getField(lookup, obj.objectId, 'CanIfRxPduCanId');
      }
    } else if (defTail === 'CanIfTxPduCfg') {
      const ul = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'CanIfTxPduUserTxConfirmationUL'),
        changes,
      );
      if (ul.toUpperCase() === 'CAN_TP' || (transport && obj.path === transport.txNpdu)) {
        respIdField = respIdField ?? getField(lookup, obj.objectId, 'CanIfTxPduCanId');
      }
    } else if (defTail === 'CanTpTxNSdu') {
      nAsField = nAsField ?? getField(lookup, obj.objectId, 'CanTpNas');
      nBsField = nBsField ?? getField(lookup, obj.objectId, 'CanTpNbs');
    } else if (defTail === 'CanTpRxNSdu') {
      nCrField = nCrField ?? getField(lookup, obj.objectId, 'CanTpNcr');
    } else if (defTail === 'DcmDspSessionRow') {
      p2Field = p2Field ?? getField(lookup, obj.objectId, 'DcmDspSessionP2ServerMax');
    } else if (defTail === 'DcmDslBuffer') {
      bufferField = bufferField ?? getField(lookup, obj.objectId, 'DcmDslBufferSize');
    } else if (defTail === 'DcmDsdService') {
      hasServiceTableEntries = true;
      const sid = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDsdSidTabServiceId'), changes),
      );
      const usedLex = effectiveFieldLexeme(
        getField(lookup, obj.objectId, 'DcmDsdServiceUsed'),
        changes,
      ).toLowerCase();
      if (sid !== null && usedLex !== 'false' && usedLex !== '0') {
        configuredServiceIds.add(sid);
      }
    } else if (defTail === 'DcmDspSecurity') {
      securityResetOnTimeoutField =
        securityResetOnTimeoutField ??
        getField(lookup, obj.objectId, 'DcmDspSecurityResetAttemptCounterOnTimeout');
    }
  }

  const dcmAvailable = Boolean(dcmModule || canTpModule || transport || diag);
  if (!hasServiceTableEntries && dcmAvailable) {
    configuredServiceIds.add(0x10);
    configuredServiceIds.add(0x3e);
    configuredServiceIds.add(0x22);
  }
  const services: DiagnosticServiceChip[] = CANONICAL_UDS_SERVICES.map((svc) => ({
    ...svc,
    enabled: configuredServiceIds.has(svc.sid),
  }));
  const enabledServiceCount = services.filter((s) => s.enabled).length;

  const reqRaw =
    effectiveFieldLexeme(reqIdField, changes) ||
    (transport ? String(transport.requestCanId) : diag ? String(diag.requestCanId) : '');
  const respRaw =
    effectiveFieldLexeme(respIdField, changes) ||
    (transport ? String(transport.responseCanId) : diag ? String(diag.responseCanId) : '');
  const nAsRaw =
    effectiveFieldLexeme(nAsField, changes) ||
    (transport ? String(transport.nAsMs / 1000) : diag ? String(diag.nAsMs / 1000) : '');
  const nBsRaw =
    effectiveFieldLexeme(nBsField, changes) ||
    (transport ? String(transport.nBsMs / 1000) : diag ? String(diag.nBsMs / 1000) : '');
  const nCrRaw =
    effectiveFieldLexeme(nCrField, changes) ||
    (transport ? String(transport.nCrMs / 1000) : diag ? String(diag.nCrMs / 1000) : '');
  const s3Ms = transport?.s3Ms ?? diag?.s3Ms ?? 5000;
  const p2Raw =
    effectiveFieldLexeme(p2Field, changes) ||
    (transport ? String(transport.p2Ms / 1000) : diag ? String(diag.p2Ms / 1000) : '');
  const bufferBytes =
    parseNonNegativeInt(effectiveFieldLexeme(bufferField, changes)) ??
    transport?.bufferBytes ??
    diag?.bufferBytes ??
    null;

  const reqMinHexDigits = transport?.requestExtended ? 8 : 3;
  const respMinHexDigits = transport?.responseExtended ? 8 : 3;

  const params: DiagnosticParamItem[] = [
    {
      id: 'reqId',
      labelKey: 'editor.diag.reqId',
      displayValue: reqRaw ? formatHexIdentifier(reqRaw, reqMinHexDigits) : '—',
      rawValue: reqRaw,
      isHex: true,
      minHexDigits: reqMinHexDigits,
      field: reqIdField,
      staged: Boolean(reqIdField && findStagedChange(changes, reqIdField.fieldId)),
    },
    {
      id: 'respId',
      labelKey: 'editor.diag.respId',
      displayValue: respRaw ? formatHexIdentifier(respRaw, respMinHexDigits) : '—',
      rawValue: respRaw,
      isHex: true,
      minHexDigits: respMinHexDigits,
      field: respIdField,
      staged: Boolean(respIdField && findStagedChange(changes, respIdField.fieldId)),
    },
    {
      id: 's3Ms',
      labelKey: 'editor.diag.s3Timeout',
      displayValue: `${s3Ms} ms`,
      rawValue: String(s3Ms),
      unit: 'ms',
      field: null,
      staged: false,
    },
    {
      id: 'p2Max',
      labelKey: 'editor.diag.p2Max',
      displayValue: p2Raw ? formatSecondsOrMs(p2Raw) : '—',
      rawValue: p2Raw,
      unit: 's',
      field: p2Field,
      staged: Boolean(p2Field && findStagedChange(changes, p2Field.fieldId)),
    },
    {
      id: 'nAs',
      labelKey: 'editor.diag.nAs',
      displayValue: nAsRaw ? formatSecondsOrMs(nAsRaw) : '—',
      rawValue: nAsRaw,
      unit: 's',
      field: nAsField,
      staged: Boolean(nAsField && findStagedChange(changes, nAsField.fieldId)),
    },
    {
      id: 'nBs',
      labelKey: 'editor.diag.nBs',
      displayValue: nBsRaw ? formatSecondsOrMs(nBsRaw) : '—',
      rawValue: nBsRaw,
      unit: 's',
      field: nBsField,
      staged: Boolean(nBsField && findStagedChange(changes, nBsField.fieldId)),
    },
    {
      id: 'nCr',
      labelKey: 'editor.diag.nCr',
      displayValue: nCrRaw ? formatSecondsOrMs(nCrRaw) : '—',
      rawValue: nCrRaw,
      unit: 's',
      field: nCrField,
      staged: Boolean(nCrField && findStagedChange(changes, nCrField.fieldId)),
    },
  ];

  // Collect session, DcmDspData & security row labels by objectId
  const sessionLabelById = new Map<string, string>();
  const sessionShortById = new Map<string, string>();
  const securityLabelById = new Map<string, string>();
  const sessions: DiagnosticSessionOption[] = [];
  const dspDataOptions: DiagnosticDspDataOption[] = [];
  for (const obj of projection.objects) {
    const defTail = shortDefName(obj.definitionId);
    if (defTail === 'DcmDspSessionRow') {
      const level = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspSessionLevel'), changes),
      );
      const label =
        level === 1
          ? 'Default (0x01)'
          : level === 2
            ? 'Programming (0x02)'
            : level === 3
              ? 'Extended (0x03)'
              : obj.shortName;
      const short =
        level === 1 ? 'Default' : level === 2 ? 'Prog' : level === 3 ? 'Ext (0x03)' : obj.shortName;
      sessionLabelById.set(obj.objectId, label);
      sessionShortById.set(obj.objectId, short);
      sessions.push({
        objectId: obj.objectId,
        path: obj.path,
        name: obj.shortName,
        level,
        label,
        shortLabel: short,
      });
    } else if (defTail === 'DcmDspSecurityRow') {
      const level = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspSecurityLevel'), changes),
      );
      securityLabelById.set(obj.objectId, level !== null ? `L${level}` : obj.shortName);
    } else if (defTail === 'DcmDspData') {
      const byteSize = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspDataByteSize'), changes),
      );
      const bitSize = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspDataSize'), changes),
      );
      dspDataOptions.push({
        objectId: obj.objectId,
        path: obj.path,
        name: obj.shortName,
        byteSize: byteSize ?? (bitSize !== null ? Math.ceil(bitSize / 8) : null),
      });
    }
  }
  sessions.sort((a, b) => (a.level ?? 999) - (b.level ?? 999) || a.name.localeCompare(b.name));

  const dids = buildDiagnosticDids(
    projection,
    lookup,
    changes,
    diag,
    bufferBytes,
    {
      sessionLabelById,
      sessionShortById,
      securityLabelById,
    },
    plan?.symbols ?? [],
  );

  // Security Rows (DcmDspSecurityRow)
  const securityResetOnTimeout =
    effectiveFieldLexeme(securityResetOnTimeoutField, changes).toLowerCase() === 'true' ||
    effectiveFieldLexeme(securityResetOnTimeoutField, changes) === '1';

  const securityRows: DiagnosticSecurityRowView[] = [];
  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DcmDspSecurityRow') continue;
    const level =
      parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspSecurityLevel'), changes),
      ) ?? 1;
    const seedSizeField = getField(lookup, obj.objectId, 'DcmDspSecuritySeedSize');
    const keySizeField = getField(lookup, obj.objectId, 'DcmDspSecurityKeySize');
    const maxAttemptsField = getField(lookup, obj.objectId, 'DcmDspSecurityNumAttDelay');
    const attemptEnabledLex = effectiveFieldLexeme(
      getField(lookup, obj.objectId, 'DcmDspSecurityAttemptCounterEnabled'),
      changes,
    )
      .trim()
      .toLowerCase();
    const attemptCounterEnabled = attemptEnabledLex
      ? attemptEnabledLex === 'true' || attemptEnabledLex === '1'
      : Boolean(maxAttemptsField);
    const delayField = getField(lookup, obj.objectId, 'DcmDspSecurityDelayTime');
    const bootDelayField = getField(lookup, obj.objectId, 'DcmDspSecurityDelayTimeOnBoot');
    const usePort =
      effectiveFieldLexeme(getField(lookup, obj.objectId, 'DcmDspSecurityUsePort'), changes) ||
      'USE_ASYNCH_CLIENT_SERVER';
    const seedFnc = effectiveFieldLexeme(
      getField(lookup, obj.objectId, 'DcmDspSecurityGetSeedFnc'),
      changes,
    );
    const keyFnc = effectiveFieldLexeme(
      getField(lookup, obj.objectId, 'DcmDspSecurityCompareKeyFnc'),
      changes,
    );
    const callbackSummary =
      seedFnc || keyFnc
        ? [seedFnc, keyFnc].filter(Boolean).join(' / ')
        : `${usePort} (SecurityAccess_${obj.shortName})`;
    const seedSub = (level * 2 - 1).toString(16).toUpperCase().padStart(2, '0');
    const keySub = (level * 2).toString(16).toUpperCase().padStart(2, '0');
    const staged = [seedSizeField, keySizeField, maxAttemptsField, delayField, bootDelayField].some(
      (f) => Boolean(f && findStagedChange(changes, f.fieldId)),
    );
    securityRows.push({
      id: obj.objectId,
      objectId: obj.objectId,
      path: obj.path,
      level,
      seedSubFnHex: `0x${seedSub}`,
      keySubFnHex: `0x${keySub}`,
      name: obj.shortName,
      seedSize: parseNonNegativeInt(effectiveFieldLexeme(seedSizeField, changes)),
      seedSizeField,
      keySize: parseNonNegativeInt(effectiveFieldLexeme(keySizeField, changes)),
      keySizeField,
      maxAttempts: parseNonNegativeInt(effectiveFieldLexeme(maxAttemptsField, changes)),
      maxAttemptsField,
      attemptCounterEnabled,
      delaySeconds: effectiveFieldLexeme(delayField, changes) || '0',
      delayField,
      bootDelaySeconds: effectiveFieldLexeme(bootDelayField, changes) || '0',
      bootDelayField,
      usePort,
      callbackSummary,
      staged,
    });
  }
  securityRows.sort((a, b) => a.level - b.level);

  // Diagnostic Routines (DcmDspRoutine)
  const routines: DiagnosticRoutineView[] = [];
  const collectAuth = (authId: string, sessionsOut: string[], secOut: string[]) => {
    const authRefs = lookup.referencesByObject.get(authId);
    if (!authRefs) return;
    for (const sid of authRefs.get('DcmDspCommonAuthorizationSessionRef') ?? []) {
      const lbl = sessionShortById.get(sid) ?? lookup.objectById.get(sid)?.shortName;
      if (lbl && !sessionsOut.includes(lbl)) sessionsOut.push(lbl);
    }
    for (const secId of authRefs.get('DcmDspCommonAuthorizationSecurityLevelRef') ?? []) {
      const lbl = securityLabelById.get(secId) ?? lookup.objectById.get(secId)?.shortName;
      if (lbl && !secOut.includes(lbl)) secOut.push(lbl);
    }
  };
  const routineParamBytes = (actionId: string, ioDefName: string, sigDefName: string): number => {
    const ioContainer = (lookup.childrenByParent.get(actionId) ?? []).find(
      (c) => shortDefName(c.definitionId) === ioDefName,
    );
    if (!ioContainer) return 0;
    let total = 0;
    for (const sig of lookup.childrenByParent.get(ioContainer.objectId) ?? []) {
      if (shortDefName(sig.definitionId) !== sigDefName) continue;
      const sz = parseNonNegativeInt(
        effectiveFieldLexeme(getField(lookup, sig.objectId, 'DcmDspRoutineParameterSize'), changes),
      );
      if (sz !== null) total += sz;
    }
    return total;
  };

  for (const obj of projection.objects) {
    if (shortDefName(obj.definitionId) !== 'DcmDspRoutine') continue;
    const identifierField = getField(lookup, obj.objectId, 'DcmDspRoutineIdentifier');
    const rawIdentifier = effectiveFieldLexeme(identifierField, changes);
    const hexDisplay = rawIdentifier ? formatHexIdentifier(rawIdentifier, 4) : '—';
    const kids = lookup.childrenByParent.get(obj.objectId) ?? [];
    const startObj = kids.find((k) => shortDefName(k.definitionId) === 'DcmDspStartRoutine');
    const stopObj = kids.find((k) => shortDefName(k.definitionId) === 'DcmDspStopRoutine');
    const resObj = kids.find((k) => shortDefName(k.definitionId) === 'DcmDspRequestRoutineResults');
    const sessionNames: string[] = [];
    const securityNames: string[] = [];
    let maxRequestBytes = 0;
    let maxResponseBytes = 0;

    for (const [actObj, opName] of [
      [startObj, 'StartRoutine'],
      [stopObj, 'StopRoutine'],
      [resObj, 'RequestRoutineResults'],
    ] as const) {
      if (!actObj) continue;
      const authIds =
        lookup.referencesByObject
          .get(actObj.objectId)
          ?.get(`DcmDsp${opName}CommonAuthorizationRef`) ?? [];
      for (const authId of authIds) collectAuth(authId, sessionNames, securityNames);
      const reqB = routineParamBytes(
        actObj.objectId,
        `DcmDsp${opName}In`,
        `DcmDsp${opName}InSignal`,
      );
      const resB = routineParamBytes(
        actObj.objectId,
        `DcmDsp${opName}Out`,
        `DcmDsp${opName}OutSignal`,
      );
      maxRequestBytes = Math.max(maxRequestBytes, reqB);
      maxResponseBytes = Math.max(maxResponseBytes, resB);
    }

    const exceedsBuffer =
      bufferBytes !== null &&
      bufferBytes >= 5 &&
      (maxRequestBytes > bufferBytes - 4 || maxResponseBytes > bufferBytes - 4);
    routines.push({
      id: obj.objectId,
      objectId: obj.objectId,
      path: obj.path,
      hexDisplay,
      rawIdentifier,
      identifierField,
      name: obj.shortName,
      supportsStart: Boolean(startObj),
      supportsStop: Boolean(stopObj),
      supportsResults: Boolean(resObj),
      sessionsText: sessionNames.length ? sessionNames.join(' / ') : 'Default / Ext',
      securityText: securityNames.length ? securityNames.join(' / ') : '',
      maxRequestBytes,
      maxResponseBytes,
      exceedsBuffer,
      staged: Boolean(identifierField && findStagedChange(changes, identifierField.fieldId)),
    });
  }

  const dem = buildDiagnosticDem(projection, lookup, changes, plan, demModule);
  const nvm = buildDiagnosticNvm(projection, lookup, changes, plan, { nvmModule, feeModule }, dem);

  return {
    available: Boolean(dcmAvailable || dids.length),
    dcmObjectId: dcmModule?.objectId ?? null,
    canTpObjectId: canTpModule?.objectId ?? null,
    params,
    services,
    enabledServiceCount,
    sessions,
    dspDataOptions,
    dids,
    securityResetOnTimeoutField,
    securityResetOnTimeout,
    securityRows,
    routines,
    dem,
    nvm,
    bufferBytes,
    addressingSummary: transport?.requestExtended
      ? '29-bit Extended DoCAN'
      : '11-bit Classical DoCAN',
  };
}
