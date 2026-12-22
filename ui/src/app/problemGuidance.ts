import type { FieldDescriptor, LinCommunicationProjection, ObjectProjection } from '../ipc/types';
import type {
  CommFocusRequest,
  DiagFocusRequest,
  SchedFocusRequest,
  SystemIoFocusRequest,
} from './shellState';
import type { CommunicationModel } from '../features/views/model/communication';
import type { DiagnosticsModel } from '../features/views/model/diagnostics';

export type ProblemSeverity = 'error' | 'warning' | 'info';
export type ProblemScope =
  'source-safety' | 'schema' | 'definition' | 'target-generation' | 'integration';

export type ProblemGuidance = {
  impactKey: string;
  hint: string | null;
  defaultFixValue: { kind: NonNullable<FieldDescriptor['kind']>; lexeme: string } | null;
};

export type SmartFixRoute =
  | {
      domain: 'communication';
      labelKey: string;
      focus: CommFocusRequest;
    }
  | {
      domain: 'diagnostics';
      labelKey: string;
      focus: DiagFocusRequest;
    }
  | {
      domain: 'scheduling';
      labelKey: string;
      focus: SchedFocusRequest;
    }
  | {
      domain: 'system-io';
      labelKey: string;
      focus: SystemIoFocusRequest;
    };

const COMM_MODULES = new Set([
  'Com',
  'CanIf',
  'Can',
  'PduR',
  'LSduR',
  'CanSM',
  'ComM',
  'CanNm',
  'Nm',
  'E2E',
]);
const LIN_MODULES = new Set(['Lin', 'LinIf', 'LinSM', 'LinTrcv']);
const NM_MODULES = new Set(['CanSM', 'ComM', 'CanNm', 'Nm']);
const DIAG_DCM_MODULES = new Set(['Dcm', 'CanTp']);
const DIAG_DEM_MODULES = new Set(['Dem']);
const DIAG_NVM_MODULES = new Set(['NvM', 'Fee', 'MemIf', 'Fls', 'Crc']);
const SCHED_MODULES = new Set(['Os', 'Rte', 'BswM']);
// Mirrors SYSTEM_IO_OVERVIEW_MODULES in features/views/model/moduleNavigation.ts
// without adding a runtime view-layer import into the shell bundle.
const SYSTEM_IO_MODULES = new Set([
  'EcuM',
  'WdgM',
  'WdgIf',
  'Wdg',
  'Gpt',
  'IoHwAb',
  'Dio',
  'Adc',
  'Pwm',
]);
// Modules without dedicated domain-view projections (MemAcc, FiM, CanTrcv, Xcp)
// intentionally resolve to `null` here so Problems offers direct 1-click Locate
// to the exact ECUC container/parameter instead of jumping to an unrelated tab.
const ASSEMBLY_KINDS = new Set([
  'APPLICATION-SW-COMPONENT-TYPE',
  'COMPOSITION-SW-COMPONENT-TYPE',
  'SW-COMPONENT-PROTOTYPE',
  'ASSEMBLY-SW-CONNECTOR',
  'DELEGATION-SW-CONNECTOR',
  'P-PORT-PROTOTYPE',
  'R-PORT-PROTOTYPE',
  'SENDER-RECEIVER-INTERFACE',
  'CLIENT-SERVER-INTERFACE',
]);

/**
 * Resolves a domain-first business view route for a validation/configuration problem,
 * allowing one-click Smart Fix Routing while preserving secondary ECUC tree lookup.
 */
export function resolveSmartFixRoute(input: {
  module: string;
  object?: ObjectProjection;
  path?: string | null;
  comm?: CommunicationModel | null;
  diag?: DiagnosticsModel | null;
  linProjection?: LinCommunicationProjection | null;
}): SmartFixRoute | null {
  const { module, object, path, comm, diag, linProjection } = input;
  const targetPath = path ?? object?.path ?? '';
  const targetObjectId = object?.objectId ?? null;

  if (LIN_MODULES.has(module)) {
    const channels = linProjection?.channels ?? [];
    const matched =
      channels.find(
        (ch) =>
          (targetPath &&
            ((ch.linIfChannelPath && targetPath.startsWith(ch.linIfChannelPath)) ||
              (ch.linChannelPath && targetPath.startsWith(ch.linChannelPath)) ||
              (ch.linSmChannelPath && targetPath.startsWith(ch.linSmChannelPath)) ||
              (ch.linTrcvChannelPath && targetPath.startsWith(ch.linTrcvChannelPath)))) ||
          false,
      ) ?? channels[0];
    if (matched) {
      return {
        domain: 'communication',
        labelKey: 'editor.problems.fixInComm',
        focus: {
          linChannelPath: matched.linIfChannelPath,
          linSubTab: module === 'LinSM' ? 'schedules' : 'frames',
        },
      };
    }
    return null;
  }

  if (COMM_MODULES.has(module)) {
    if (NM_MODULES.has(module)) {
      return {
        domain: 'communication',
        labelKey: 'editor.problems.fixInComm',
        focus: { subTab: 'nm' },
      };
    }
    if (module === 'PduR' || /ComGw|PduRRoutingPath/i.test(targetPath)) {
      return {
        domain: 'communication',
        labelKey: 'editor.problems.fixInComm',
        focus: { channel: 'GW' },
      };
    }
    if (comm) {
      for (const frame of comm.frames) {
        const matchedSig = frame.signals.find(
          (sig) =>
            (targetObjectId && sig.objectId === targetObjectId) ||
            (targetPath && sig.comSignalPath && targetPath.startsWith(sig.comSignalPath)),
        );
        if (matchedSig) {
          return {
            domain: 'communication',
            labelKey: 'editor.problems.fixInComm',
            focus: {
              channel: frame.channelId,
              subTab: 'matrix',
              frameId: frame.id,
              signalId: matchedSig.id,
            },
          };
        }
        if (
          (targetObjectId &&
            (frame.objectId === targetObjectId || frame.comPduObjectId === targetObjectId)) ||
          (targetPath &&
            (targetPath.includes(`/${frame.name}`) || targetPath.endsWith(`/${frame.name}`)))
        ) {
          return {
            domain: 'communication',
            labelKey: 'editor.problems.fixInComm',
            focus: {
              channel: frame.channelId,
              subTab: 'matrix',
              frameId: frame.id,
            },
          };
        }
      }
    }
    const defId = object?.definitionId ?? '';
    const isCommMatrixEntity =
      /ComSignal|ComSignalGroup|ComIPdu|CanIfTxPdu|CanIfRxPdu|CanController|CanHardwareObject|E2E/i.test(
        defId,
      );
    if (!isCommMatrixEntity && !(comm && (comm.frames.length > 0 || comm.channels.length > 0))) {
      return null;
    }
    return {
      domain: 'communication',
      labelKey: 'editor.problems.fixInComm',
      focus: {
        ...(comm?.channels[0]?.id ? { channel: comm.channels[0].id } : {}),
        subTab: 'matrix',
      },
    };
  }

  if (DIAG_DEM_MODULES.has(module)) {
    const matchedEvent = diag?.dem.events.find(
      (ev) =>
        (targetObjectId && ev.objectId === targetObjectId) ||
        (targetPath && targetPath.includes(`/${ev.name}`)),
    );
    return {
      domain: 'diagnostics',
      labelKey: 'editor.problems.fixInDiag',
      focus: {
        tab: 'dem',
        ...(matchedEvent ? { demEventId: matchedEvent.id } : {}),
      },
    };
  }

  if (DIAG_NVM_MODULES.has(module)) {
    const matchedBlock = diag?.nvm.blocks.find(
      (blk) =>
        (targetObjectId && blk.objectId === targetObjectId) ||
        (targetPath && targetPath.includes(`/${blk.name}`)),
    );
    return {
      domain: 'diagnostics',
      labelKey: 'editor.problems.fixInDiag',
      focus: {
        tab: 'nvm',
        ...(matchedBlock
          ? {
              nvmBlockId: matchedBlock.objectId,
              ...(matchedBlock.blockId !== null ? { highlightBlockId: matchedBlock.blockId } : {}),
            }
          : {}),
      },
    };
  }

  if (DIAG_DCM_MODULES.has(module)) {
    const matchedDid = diag?.dids.find(
      (did) =>
        (targetObjectId && did.objectId === targetObjectId) ||
        (targetPath && targetPath.includes(`/${did.name}`)),
    );
    if (matchedDid) {
      return {
        domain: 'diagnostics',
        labelKey: 'editor.problems.fixInDiag',
        focus: { tab: 'did', didId: matchedDid.id },
      };
    }
    const matchedRoutine = diag?.routines.find(
      (rtn) =>
        (targetObjectId && rtn.objectId === targetObjectId) ||
        (targetPath && targetPath.includes(`/${rtn.name}`)),
    );
    if (matchedRoutine) {
      return {
        domain: 'diagnostics',
        labelKey: 'editor.problems.fixInDiag',
        focus: { tab: 'security', routineId: matchedRoutine.id },
      };
    }
    const matchedSec = diag?.securityRows.find(
      (sec) =>
        (targetObjectId && sec.objectId === targetObjectId) ||
        (targetPath && sec.path && targetPath.startsWith(sec.path)),
    );
    if (matchedSec) {
      return {
        domain: 'diagnostics',
        labelKey: 'editor.problems.fixInDiag',
        focus: { tab: 'security', securityRowId: matchedSec.id },
      };
    }
    return {
      domain: 'diagnostics',
      labelKey: 'editor.problems.fixInDiag',
      focus: { tab: 'did' },
    };
  }

  if (object && ASSEMBLY_KINDS.has(object.kind)) {
    const isInstance = object.kind === 'SW-COMPONENT-PROTOTYPE';
    const isConnector =
      object.kind === 'ASSEMBLY-SW-CONNECTOR' || object.kind === 'DELEGATION-SW-CONNECTOR';
    return {
      domain: 'scheduling',
      labelKey: 'editor.problems.fixInAssembly',
      focus: {
        tab: 'assembly',
        ...(isInstance ? { instancePath: object.path } : {}),
        ...(isConnector ? { connectorPath: object.path } : {}),
      },
    };
  }

  if (SCHED_MODULES.has(module)) {
    return {
      domain: 'scheduling',
      labelKey: 'editor.problems.fixInSched',
      focus: {
        tab: 'tasks',
        ...(targetPath ? { taskPath: targetPath } : {}),
      },
    };
  }

  if (SYSTEM_IO_MODULES.has(module)) {
    return {
      domain: 'system-io',
      labelKey: 'editor.problems.fixInSystemIo',
      focus: { moduleId: module },
    };
  }

  return null;
}

/**
 * Derives clear impact scope, actionable correction hint, and deterministic safe fix
 * (e.g. staging a schema-defined default value) without altering original standard diagnostics.
 */
export function deriveProblemGuidance(input: {
  severity: ProblemSeverity;
  scope?: ProblemScope;
  remedy?: string;
  field?: FieldDescriptor;
  t: (key: string, params?: Record<string, unknown>) => string;
}): ProblemGuidance {
  const { severity, scope, remedy, field, t } = input;

  let impactKey = 'editor.problems.impactInfo';
  if (severity === 'warning') {
    impactKey = 'editor.problems.impactWarning';
  } else if (severity === 'error') {
    if (scope === 'target-generation' || scope === 'integration') {
      impactKey = 'editor.problems.impactGeneration';
    } else if (scope === 'source-safety' || scope === 'schema') {
      impactKey = 'editor.problems.impactParsing';
    } else {
      impactKey = 'editor.problems.impactValidation';
    }
  }

  let hint: string | null = remedy?.trim() ? remedy.trim() : null;
  if (!hint && field) {
    if (field.minimum !== null || field.maximum !== null) {
      hint = t('editor.problems.hintRange', {
        minimum: field.minimum ?? '−∞',
        maximum: field.maximum ?? '+∞',
      });
    } else if (field.enumeration.length > 0) {
      hint = t('editor.problems.hintEnum', {
        choices: field.enumeration.slice(0, 4).join(' / '),
      });
    } else if (field.defaultValue) {
      hint = t('editor.problems.hintDefault', { value: field.defaultValue.lexeme });
    }
  }

  // Only offer a one-click stage fix when the field is writable, has an authoritative
  // definition default value, and currently differs from or lacks that default.
  let defaultFixValue: ProblemGuidance['defaultFixValue'] = null;
  if (field && field.writable && field.kind && field.kind !== 'reference' && field.defaultValue) {
    const currentLexeme = field.current.state === 'explicit' ? field.current.value.lexeme : null;
    if (currentLexeme !== field.defaultValue.lexeme) {
      defaultFixValue = { kind: field.kind, lexeme: field.defaultValue.lexeme };
    }
  }

  return { impactKey, hint, defaultFixValue };
}
