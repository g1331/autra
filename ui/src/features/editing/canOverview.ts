import type { IntegrationInspection, ProjectProjection } from '../../ipc/types';
import { parseCanIfIdType } from '../../shared/canIdType';
import { applicationPeriodMs } from './applicationPeriod';
import { moduleLabel, moduleName } from '../project/projectGroups';
import type { ObjectMarks, TreeNode } from '../project/projectGroups';

const commOrder = ['Com', 'PduR', 'CanIf', 'Can'] as const;
const auxOrder = ['Dcm', 'CanTp', 'Dem', 'Os', 'Rte'] as const;

export type OverviewStackModule = (typeof commOrder)[number] | (typeof auxOrder)[number];

export type StackNode = {
  module: OverviewStackModule;
  objectId: string;
  containerCount: number;
  errors: number;
  warnings: number;
  modified: boolean;
  lane: 'comm' | 'aux';
};

export type CanMatrixRow = {
  id: string;
  objectId: string | null;
  name: string;
  canId: string;
  direction: 'TX' | 'RX' | '';
  payload: string;
  period: string;
  errors: number;
  modified: boolean;
};

function countDescendants(node: TreeNode): number {
  return node.children.reduce((sum, child) => sum + 1 + countDescendants(child), 0);
}

/** Derives the communication stack nodes present in the current project tree. */
export function buildStackNodes(
  tree: readonly TreeNode[],
  marks: ReadonlyMap<string, ObjectMarks>,
): { comm: StackNode[]; aux: StackNode[] } {
  const modules = tree.find((node) => node.key === 'group:modules')?.children ?? [];
  const byModule = new Map<string, TreeNode>();
  for (const node of modules) {
    if (node.type !== 'object') continue;
    const name = moduleLabel(node.object);
    if (!byModule.has(name)) byModule.set(name, node);
  }
  const make = (name: OverviewStackModule, lane: 'comm' | 'aux'): StackNode | null => {
    const node = byModule.get(name);
    if (!node || node.type !== 'object') return null;
    const mark = marks.get(node.key);
    return {
      module: name,
      objectId: node.key,
      containerCount: countDescendants(node),
      errors: mark?.errors ?? 0,
      warnings: mark?.warnings ?? 0,
      modified: Boolean(mark?.modified || mark?.unapplied),
      lane,
    };
  };
  return {
    comm: commOrder.map((name) => make(name, 'comm')).filter((n): n is StackNode => n !== null),
    aux: auxOrder.map((name) => make(name, 'aux')).filter((n): n is StackNode => n !== null),
  };
}

function formatCanId(lexeme: string | null): string {
  if (!lexeme) return '—';
  const trimmed = lexeme.trim();
  if (/^0x/i.test(trimmed)) return `0x${trimmed.slice(2).toUpperCase()}`;
  if (/^\d+$/.test(trimmed)) return `0x${BigInt(trimmed).toString(16).toUpperCase()}`;
  return trimmed;
}

/**
 * Derives a flat CAN PDU / frame matrix from real ECUC CanIf containers (and
 * enriches with integration plan signals when available). Never fabricates rows.
 */
export function buildCanMatrix(
  projection: ProjectProjection | null,
  marks: ReadonlyMap<string, ObjectMarks>,
  inspection: IntegrationInspection | null,
): CanMatrixRow[] {
  if (!projection) return [];
  const fieldsByObject = new Map<string, Map<string, string>>();
  for (const field of projection.fields) {
    const value =
      field.current.state === 'explicit'
        ? field.current.value.lexeme
        : (field.defaultValue?.lexeme ?? '');
    if (!value) continue;
    const shortDef = field.definitionId.split('/').at(-1) ?? field.definitionId;
    let map = fieldsByObject.get(field.objectId);
    if (!map) fieldsByObject.set(field.objectId, (map = new Map()));
    map.set(shortDef, value);
  }

  const planSignalByCanIfPdu = new Map<
    string,
    NonNullable<IntegrationInspection['description']>['signals'][number]
  >();
  for (const sig of inspection?.description?.signals ?? []) {
    if (!planSignalByCanIfPdu.has(sig.canIfPdu)) {
      planSignalByCanIfPdu.set(sig.canIfPdu, sig);
    }
  }

  const rows: CanMatrixRow[] = [];
  for (const object of projection.objects) {
    const defTail = object.definitionId?.split('/').at(-1) ?? '';
    const isTx = defTail === 'CanIfTxPduCfg';
    const isRx = defTail === 'CanIfRxPduCfg';
    if (!isTx && !isRx && object.kind !== 'CAN-FRAME-TRIGGERING') continue;
    const fields = fieldsByObject.get(object.objectId);
    const planSignal = object.path ? planSignalByCanIfPdu.get(object.path) : undefined;
    const idLexeme =
      fields?.get('CanIfTxPduCanId') ??
      fields?.get('CanIfRxPduCanId') ??
      fields?.get('IDENTIFIER') ??
      null;
    const dlc =
      fields?.get('CanIfTxPduDataLength') ??
      fields?.get('CanIfRxPduDataLength') ??
      fields?.get('CanIfTxPduDlc') ??
      fields?.get('CanIfRxPduDlc') ??
      fields?.get('FRAME-LENGTH') ??
      (planSignal ? String(planSignal.dlc) : '');
    const idType = fields?.get('CanIfTxPduCanIdType') ?? fields?.get('CanIfRxPduCanIdType') ?? '';
    const { isFd } = parseCanIfIdType(idType, isRx, planSignal);
    const payload = dlc ? `${isFd ? 'FD · ' : ''}${dlc} B` : isFd ? 'CAN FD' : '—';
    const mark = marks.get(object.objectId);
    rows.push({
      id: object.objectId,
      objectId: object.objectId,
      name: object.shortName,
      canId: formatCanId(idLexeme),
      direction: isTx ? 'TX' : isRx ? 'RX' : '',
      payload,
      period: '—',
      errors: mark?.errors ?? 0,
      modified: Boolean(mark?.modified || mark?.unapplied),
    });
  }

  // Fallback to integration plan signals when the project has no CanIf PDU containers exposed.
  if (!rows.length && inspection?.description?.signals.length) {
    const canIfModule = projection.objects.find(
      (obj) =>
        obj.kind === 'ECUC-MODULE-CONFIGURATION-VALUES' &&
        (moduleName(obj) === 'CanIf' || obj.shortName === 'CanIf'),
    );
    const periodMs = applicationPeriodMs(inspection.description);
    for (const signal of inspection.description.signals) {
      rows.push({
        id: `signal:${signal.port}`,
        objectId: canIfModule?.objectId ?? null,
        name: signal.port,
        canId: `0x${signal.canId.toString(16).toUpperCase()}`,
        direction: signal.receive ? 'RX' : 'TX',
        payload: `${signal.fd ? 'FD · ' : ''}${signal.dlc} B`,
        period: periodMs ? `${periodMs} ms` : '—',
        errors: 0,
        modified: false,
      });
    }
  }

  return rows;
}
