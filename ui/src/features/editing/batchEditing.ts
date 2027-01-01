import { composedMessage, isMessage, message, ProductError } from '../../i18n';
import type { Text } from '../../i18n';
import { planDiagnosticFixes as requestDiagnosticFixPlan } from '../../ipc';
import type { DiagnosticFixSelection, IntegrationInspection, WorkspaceView } from '../../ipc/types';
import {
  classifyRemediationApplyError,
  getEditCapabilityBlockReason,
  getRemediationApplyBlockReason,
  type RemediationPreviewMode,
} from './remediationPreview';
import { errorText, headline } from '../../shared/ui/forms';
import type { Notice } from '../../shared/ui/forms';
import { summarizeBitOverlapFromAst } from '../../app/errorSummary';
import type { ChangeSet, ConfigurationChange, FieldDescriptor } from '../../ipc/types';
import {
  activeSessionFingerprint,
  getRefreshCoordinator,
  invalidateRefreshLanes,
  isStaleSupersededError,
} from '../../app/refreshQueue';
import type { WorkbenchSession } from '../../app/session';
import type { Stage, StageState } from '../delivery/stages';

/** Display name of a field, as its inspector label shows it. */
export function fieldName(field: Pick<FieldDescriptor, 'definitionId'>): string {
  return field.definitionId.split('#').pop()?.split('/').pop() ?? field.definitionId;
}

/**
 * The backend prefixes a rejected value with the change context naming its field.
 * Returns the field and the reason without that context, or null for other errors.
 */
export function fieldRejection(
  error: unknown,
  fields: readonly FieldDescriptor[],
): { field: FieldDescriptor; message: Text } | null {
  if (!Array.isArray(error) || error.length < 2) return null;
  const [context, ...reason] = error;
  if (!isMessage(context) || context.key !== 'backend.arxml.changes.field_change_context')
    return null;
  let reference: unknown;
  try {
    reference = JSON.parse(String(context.params.field));
  } catch {
    return null;
  }
  const fieldId =
    typeof reference === 'object' && reference !== null && 'fieldId' in reference
      ? reference.fieldId
      : null;
  const field = fields.find((item) => item.fieldId === fieldId);
  if (!field) return null;
  const detail = errorText(reason.length === 1 ? reason[0] : reason);
  return {
    field,
    message:
      reason.some(
        (item) =>
          isMessage(item) &&
          (item.key === 'backend.definitions.validation.integer_out_of_range' ||
            item.key === 'backend.definitions.validation.float_out_of_range'),
      ) &&
      (field.minimum !== null || field.maximum !== null)
        ? composedMessage(
            'workflow.error.fieldRange',
            { reason: detail },
            { minimum: field.minimum ?? '−∞', maximum: field.maximum ?? '+∞' },
          )
        : detail,
  };
}

/** One diagnostic of a rejected change, split into the fields the problems window shows. */
export type RejectedDiagnostic = {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: Text;
  remedy: Text;
  /** Object path, or the field's object path for a rejected value. */
  path: string;
  file: string;
  objectId: string | null;
  fieldId: string | null;
  sourceId: string | null;
};
export type Rejection = { items: RejectedDiagnostic[]; detail: Text };

/**
 * The diagnostics in a rejected change: each `*_diagnostic_context` message is followed by
 * the diagnostic's message and remedy, possibly inside nested message lists.
 */
export function rejectedDiagnostics(error: unknown): RejectedDiagnostic[] {
  const items: RejectedDiagnostic[] = [];
  const text = (value: unknown) => (value === undefined || value === null ? '' : String(value));
  const visit = (list: unknown[]) =>
    list.forEach((item, index) => {
      if (Array.isArray(item)) return visit(item);
      if (!isMessage(item)) return;
      const params = item.params;
      const message = list[index + 1] === undefined ? '' : errorText(list[index + 1]);
      const remedy = list[index + 2] === undefined ? '' : errorText(list[index + 2]);
      if (item.key === 'backend.arxml.changes.configuration_diagnostic_context') {
        let severity: RejectedDiagnostic['severity'] = 'error';
        try {
          const parsed: unknown = JSON.parse(text(params.severity));
          if (parsed === 'warning' || parsed === 'info') severity = parsed;
        } catch {
          // An unreadable severity stays an error: the change was refused.
        }
        items.push({
          severity,
          code: text(params.code),
          message,
          remedy,
          path: text(params.path),
          file: text(params.file),
          objectId: text(params.object_id) || null,
          fieldId: text(params.field_id) || null,
          sourceId: text(params.source_id) || null,
        });
      } else if (item.key === 'backend.arxml.integration_diagnostic_context')
        items.push({
          severity: 'error',
          code: text(params.code),
          message,
          remedy,
          path: text(params.object),
          file: text(params.file),
          objectId: null,
          fieldId: null,
          sourceId: null,
        });
    });
  if (Array.isArray(error)) visit(error);
  return items;
}

interface Dependencies {
  invalidateAfterEdit: () => void;
  markStage: (key: Stage, state: StageState, detail: Text) => void;
  acceptIntegration: (report: IntegrationInspection) => void;
}

export function createBatchEditing(session: WorkbenchSession, dependencies: Dependencies) {
  const { invalidateAfterEdit, markStage, acceptIntegration } = dependencies;
  const { stateRef, running, capabilitiesRef, epoch, call, patchState, changeConfirmation } =
    session;
  const setBusy = session.field('busy');
  const setNotice = session.field('notice');
  const setIntegrationNotice = session.field('integrationNotice');

  function rejection(
    key: string,
    error: unknown,
  ): { notice: Notice; fieldErrors: Record<string, Text>; rejection: Rejection } {
    const detail = errorText(error);
    const projection = stateRef.current.projection;
    const field = fieldRejection(error, projection?.fields ?? []);
    const bitOverlapSummary = summarizeBitOverlapFromAst(error, projection);
    let items = rejectedDiagnostics(error);
    if (!items.length) {
      // A rejected value or a reply without diagnostics is still shown field by field.
      const object = field
        ? projection?.objects.find((item) => item.objectId === field.field.objectId)
        : undefined;
      items = [
        {
          severity: 'error',
          code: '',
          message: bitOverlapSummary ?? (field ? field.message : headline(error)),
          remedy: '',
          path: object ? `${object.path} · ${fieldName(field!.field)}` : '',
          file: object
            ? (projection?.sources.find((source) => source.sourceId === object.sourceId)?.path ??
              '')
            : '',
          objectId: object?.objectId ?? null,
          fieldId: field?.field.fieldId ?? null,
          sourceId: object?.sourceId ?? null,
        },
      ];
    }
    const rejected = { items, detail };
    if (bitOverlapSummary) {
      return {
        notice: {
          tone: 'error',
          text: bitOverlapSummary,
          detail,
          operation: 'validation',
          ...(field ? { fieldId: field.field.fieldId } : {}),
          rejected: true,
        },
        fieldErrors: field ? { [field.field.fieldId]: bitOverlapSummary } : {},
        rejection: rejected,
      };
    }
    if (!field)
      return {
        notice: {
          tone: 'error',
          text: composedMessage(key, { error: headline(error) }),
          detail,
          rejected: true,
        },
        fieldErrors: {},
        rejection: rejected,
      };
    return {
      notice: {
        tone: 'error',
        text: composedMessage(
          'workflow.error.batchFieldRejected',
          { error: field.message },
          { field: fieldName(field.field) },
        ),
        detail,
        fieldId: field.field.fieldId,
        rejected: true,
      },
      fieldErrors: { [field.field.fieldId]: field.message },
      rejection: rejected,
    };
  }

  function stageChange(change: ConfigurationChange): boolean {
    if (stateRef.current.updateInstalling) return false;
    const changes = stateRef.current.changes;
    const index = changes.findIndex((item) => item.changeId === change.changeId);
    replaceDrafts(
      index < 0
        ? [...changes, change]
        : changes.map((item, position) => (position === index ? change : item)),
    );
    return true;
  }

  function replaceDrafts(changes: ConfigurationChange[]) {
    // A rejection belongs to the value that caused it; editing that field retracts it.
    const previous = stateRef.current.changes;
    const edited = [
      ...previous.filter((change) => !changes.includes(change)),
      ...changes.filter((change) => !previous.includes(change)),
    ].flatMap((change) =>
      'field' in change && change.field.kind === 'existing' ? [change.field.fieldId] : [],
    );
    const fieldErrors = Object.fromEntries(
      Object.entries(stateRef.current.fieldErrors).filter(([fieldId]) => !edited.includes(fieldId)),
    );
    const notice = stateRef.current.notice;
    patchState({
      changes,
      changePreview: null,
      preparedChangeSet: null,
      fieldErrors,
      ...(notice?.fieldId && edited.includes(notice.fieldId)
        ? { notice: null, rejection: null }
        : {}),
    });
    changeConfirmation.current?.(false);
    changeConfirmation.current = null;
  }

  function discardChanges(changeId?: string) {
    replaceDrafts(
      changeId === undefined
        ? []
        : stateRef.current.changes.filter((item) => item.changeId !== changeId),
    );
  }

  function cancelChangePreview() {
    patchState({ changePreview: null, preparedChangeSet: null });
    changeConfirmation.current?.(false);
    changeConfirmation.current = null;
  }

  function cancelRemediationPreview() {
    patchState({ remediationPreview: null, remediationPreviewError: null });
  }

  async function planDiagnosticFixes(
    selections: DiagnosticFixSelection[],
    mode?: RemediationPreviewMode,
  ): Promise<boolean> {
    const current = stateRef.current;
    if (!current.projection || !selections.length || running.current) return false;
    const editBlock = getEditCapabilityBlockReason(
      current.projection,
      capabilitiesRef.current ?? current.capabilities,
    );
    if (editBlock) {
      setNotice({ tone: 'info', text: editBlock });
      return false;
    }
    if (current.changes.length > 0 || current.integrationUnapplied) {
      setNotice({ tone: 'info', text: message('shell.reason.draft') });
      return false;
    }
    running.current = true;
    patchState({
      busy: message('activity.planDiagnosticFixes'),
      notice: null,
      remediationPreviewError: null,
    });
    const generation = epoch.current;
    const plannedWorkspaceEpoch = current.projection.workspaceEpoch;
    try {
      const preview = await requestDiagnosticFixPlan(call, selections);
      if (generation !== epoch.current) return false;
      const latest = stateRef.current;
      const latestProjection = latest.projection;
      if (!latestProjection || latestProjection.workspaceEpoch !== plannedWorkspaceEpoch) {
        return false;
      }
      if (latest.changes.length > 0 || latest.integrationUnapplied) {
        setNotice({ tone: 'info', text: message('shell.reason.draft') });
        return false;
      }
      const latestCapabilities = capabilitiesRef.current ?? latest.capabilities;
      patchState({
        remediationPreview: {
          preview,
          selections,
          diagnostics: latestProjection.diagnostics,
          mode: mode ?? (selections.length > 1 ? 'batch' : 'single'),
          plannedIdentity: {
            workspaceEpoch: preview.changeSet.workspaceEpoch || latestProjection.workspaceEpoch,
            inputFingerprint:
              preview.changeSet.inputFingerprint ||
              latestCapabilities?.fingerprint ||
              latestProjection.inputFingerprint,
            definitionFingerprint:
              preview.changeSet.definitionFingerprint ||
              latestCapabilities?.definitionFingerprint ||
              latestProjection.definitionFingerprint,
          },
          staleReason: null,
          staleKind: null,
        },
        remediationPreviewError: null,
      });
      return true;
    } catch (error) {
      if (generation !== epoch.current) return false;
      const rejected = rejection('workflow.error.remediationPlan', error);
      patchState({
        remediationPreview: null,
        remediationPreviewError: null,
        notice: rejected.notice,
        rejection: rejected.rejection,
      });
      return false;
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  async function applyRemediationPreview(): Promise<boolean> {
    const current = stateRef.current;
    if (!current.remediationPreview || running.current) {
      return false;
    }
    const block = getRemediationApplyBlockReason({
      session: current.remediationPreview,
      busy: current.busy,
      updateInstalling: current.updateInstalling,
      capabilities: capabilitiesRef.current ?? current.capabilities,
      projection: current.projection,
      unappliedCount: current.changes.length,
      integrationUnapplied: current.integrationUnapplied,
    });
    if (block) {
      if (block.kind === 'drafts') {
        setNotice({ tone: 'info', text: block.reason });
      }
      return false;
    }
    return commit(
      current.remediationPreview.preview.changeSet,
      current.remediationPreview.preview.changePreview.changeRevision,
      undefined,
      { remediation: true },
    );
  }

  async function prepareChanges() {
    const current = stateRef.current;
    if (!current.projection || !current.changes.length || running.current) return;
    const changeSet: ChangeSet = {
      workspaceEpoch: current.projection.workspaceEpoch,
      inputFingerprint: capabilitiesRef.current!.fingerprint,
      definitionFingerprint: current.projection.definitionFingerprint,
      changes: current.changes,
    };
    running.current = true;
    patchState({
      busy: message('activity.previewChanges'),
      notice: null,
      fieldErrors: {},
      rejection: null,
    });
    const generation = epoch.current;
    try {
      const preview = await call('prepare_configuration_change', { changeSet });
      if (generation !== epoch.current) return;
      if (stateRef.current.changes !== current.changes)
        throw new ProductError(message('workflow.error.draftChanged'));
      patchState({ changePreview: preview, preparedChangeSet: changeSet });
    } catch (error) {
      if (generation !== epoch.current) return;
      patchState({
        changePreview: null,
        preparedChangeSet: null,
        ...rejection('workflow.error.batchPreview', error),
      });
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  async function applyChanges(): Promise<boolean> {
    const { changePreview, preparedChangeSet } = stateRef.current;
    if (!changePreview || !preparedChangeSet || running.current) return false;
    const generation = epoch.current;
    const applied = await commit(preparedChangeSet, changePreview.changeRevision);
    if (generation === epoch.current) {
      changeConfirmation.current?.(applied);
      changeConfirmation.current = null;
    }
    return applied;
  }

  /**
   * Applies the draft of one existing field on its own (ADR 0020 decision 3): the same
   * prepare and apply transaction as a batch, without the preview dialog. Other drafts stay.
   */
  async function applyField(fieldId: string): Promise<boolean> {
    const current = stateRef.current;
    const change = current.changes.find(
      (item) => 'field' in item && item.field.kind === 'existing' && item.field.fieldId === fieldId,
    );
    if (!current.projection || !change || running.current) return false;
    const changeSet: ChangeSet = {
      workspaceEpoch: current.projection.workspaceEpoch,
      inputFingerprint: capabilitiesRef.current!.fingerprint,
      definitionFingerprint: current.projection.definitionFingerprint,
      changes: [change],
    };
    return commit(
      changeSet,
      async () => (await call('prepare_configuration_change', { changeSet })).changeRevision,
      fieldId,
    );
  }

  /** Publishes a change set; on success only its own changes leave the drafts. */
  async function commit(
    changeSet: ChangeSet,
    revision: string | (() => Promise<string>),
    fieldId?: string,
    options?: { remediation?: boolean },
  ): Promise<boolean> {
    const isRemediation = Boolean(options?.remediation);
    const before = stateRef.current;
    const remaining = () =>
      stateRef.current.changes.filter((change) => !changeSet.changes.includes(change));
    const otherErrors = () =>
      fieldId === undefined
        ? {}
        : Object.fromEntries(
            Object.entries(stateRef.current.fieldErrors).filter(([id]) => id !== fieldId),
          );
    running.current = true;
    // A single apply leaves another field's rejection notice with that field's cell error.
    const notice = stateRef.current.notice;
    const keepNotice = fieldId !== undefined && notice?.fieldId && notice.fieldId !== fieldId;
    patchState({
      busy: message('activity.apply'),
      notice: keepNotice ? notice : null,
      ...(isRemediation ? { remediationPreviewError: null } : {}),
      fieldErrors: otherErrors(),
      ...(keepNotice ? {} : { rejection: null }),
    });
    const generation = epoch.current;
    const fingerprintBefore = capabilitiesRef.current?.fingerprint;
    try {
      const changeRevision = typeof revision === 'string' ? revision : await revision();
      if (generation !== epoch.current) return false;
      const result = await call('apply_configuration_change', {
        changeSet,
        changeRevision,
      });
      if (generation !== epoch.current) return false;
      if (fingerprintBefore !== capabilitiesRef.current?.fingerprint) invalidateAfterEdit();
      invalidateRefreshLanes(session, ['assembly', 'gateway', 'lin', 'integration']);
      const coordinator = getRefreshCoordinator(session);
      const nextFp = result.projection.inputFingerprint || activeSessionFingerprint(session);
      if (nextFp) {
        coordinator.autoInspectedFingerprint = nextFp;
      }
      const docKind = stateRef.current.activeDocument.kind;
      const objectIds = new Set(result.projection.objects.map((object) => object.objectId));
      const selectedIds = stateRef.current.objectSelection.filter((id) => objectIds.has(id));
      const requestedId = result.selectionId ?? result.createdIds[0]?.objectId;
      const nextId =
        requestedId && objectIds.has(requestedId)
          ? requestedId
          : stateRef.current.activeObjectId && objectIds.has(stateRef.current.activeObjectId)
            ? stateRef.current.activeObjectId
            : null;
      if (nextId && !selectedIds.includes(nextId)) selectedIds.push(nextId);
      // The batch is committed; a later read failure must not retain its draft
      // or report the already-published changes as rejected.
      patchState({
        projection: result.projection,
        projectionStatus: 'ready',
        projectionError: null,
        workspace: before.workspace
          ? { ...before.workspace, dirty: result.projection.dirty }
          : null,
        changes: remaining(),
        changePreview: null,
        preparedChangeSet: null,
        remediationPreview: null,
        remediationPreviewError: null,
        activeObjectId: nextId,
        treeRevealId: nextId,
        objectSelection: selectedIds,
        assemblyProjection: null,
        assemblyProjectionStatus:
          docKind === 'scheduling' || docKind === 'architecture' || docKind === 'testbench'
            ? 'loading'
            : 'idle',
        assemblyProjectionError: null,
        assemblyProjectionFingerprint: null,
        gatewayProjection: null,
        gatewayProjectionStatus: docKind === 'communication' ? 'loading' : 'idle',
        gatewayProjectionError: null,
        gatewayProjectionFingerprint: null,
        linProjection: null,
        linProjectionStatus: 'idle',
        linProjectionError: null,
        linProjectionFingerprint: null,
        integrationInspection: null,
        integrationIssues: [],
        integrationPreview: null,
      });
      let view: WorkspaceView;
      try {
        view = await call('workspace_view');
      } catch (error) {
        if (generation !== epoch.current) return false;
        setNotice({
          tone: 'error',
          text: composedMessage('workflow.error.batchReadView', { error: errorText(error) }),
        });
        return true;
      }
      if (generation !== epoch.current) return false;
      patchState({
        projection: result.projection,
        workspace: view,
        changes: remaining(),
        changePreview: null,
        preparedChangeSet: null,
        remediationPreview: null,
        remediationPreviewError: null,
        activeObjectId: nextId,
        treeRevealId: nextId,
        objectSelection: selectedIds,
      });
      if (view.integrationCandidate || before.integrationInspection) {
        const inspectSeq = ++coordinator.seq.integration;
        patchState({
          integrationInspection: null,
          integrationIssues: [],
          integrationPreview: null,
          integrationNotice: message('workflow.integration.rechecking'),
        });
        try {
          const report = await call('inspect_integration');
          if (generation !== epoch.current || coordinator.seq.integration !== inspectSeq)
            return false;
          const integration = stateRef.current;
          acceptIntegration(report);
          if (integration.integrationUnapplied)
            patchState({
              connectionDrafts: integration.connectionDrafts,
              variantSelection: integration.variantSelection,
              signalDrafts: integration.signalDrafts,
              integrationIds: integration.integrationIds,
              integrationPeriod: integration.integrationPeriod,
              integrationUnapplied: true,
            });
          setIntegrationNotice(
            report.description
              ? message('workflow.integration.recheckedUnsaved')
              : message('controller.integration.failed'),
          );
        } catch (error) {
          if (
            isStaleSupersededError(error) ||
            generation !== epoch.current ||
            coordinator.seq.integration !== inspectSeq
          ) {
            return false;
          }
          const text = errorText(error);
          markStage('validate', 'failed', text);
          setIntegrationNotice(
            composedMessage('workflow.error.integrationRecheckRequired', { error: text }),
          );
          setNotice({
            tone: 'error',
            text: composedMessage('workflow.error.batchRecheck', { error: text }),
          });
        }
      }
      if (!stateRef.current.notice) {
        const field = before.projection?.fields.find((item) => item.fieldId === fieldId);
        setNotice({
          tone: 'success',
          text: isRemediation
            ? message('workflow.remediation.applied', { count: changeSet.changes.length })
            : field
              ? message('workflow.batch.fieldApplied', { field: fieldName(field) })
              : message('workflow.batch.applied', { count: changeSet.changes.length }),
        });
      }
      return true;
    } catch (error) {
      if (generation !== epoch.current) return false;
      const rejected = rejection('workflow.error.draftsRejected', error);
      const field = before.projection?.fields.find((item) => item.fieldId === fieldId);
      if (field) {
        // A single field's rejection stays on its cell even when the backend names no field.
        const reason = rejected.fieldErrors[field.fieldId] ?? errorText(error);
        rejected.fieldErrors = { [field.fieldId]: reason };
        rejected.notice = {
          tone: 'error',
          text: composedMessage(
            'workflow.error.fieldRejected',
            { error: reason },
            { field: fieldName(field) },
          ),
          detail: errorText(error),
          fieldId: field.fieldId,
          rejected: true,
        };
      }
      if (isRemediation) {
        const staleStatus = classifyRemediationApplyError(error);
        const activePreview = stateRef.current.remediationPreview;
        // Fail-closed: keep RemediationPreviewDialog open with the backend rejection visible inside,
        // and mark staleReason whenever the rejection invalidates this preview or edit permission.
        patchState({
          ...(activePreview && staleStatus.stale
            ? {
                remediationPreview: {
                  ...activePreview,
                  staleReason:
                    staleStatus.reason ?? message('workflow.remediation.stalePreviewReason'),
                  staleKind: staleStatus.kind ?? 'stale',
                },
              }
            : {}),
          remediationPreviewError: rejected.notice,
          rejection: rejected.rejection,
        });
        return false;
      }
      patchState({
        changePreview: null,
        preparedChangeSet: null,
        notice: rejected.notice,
        fieldErrors: { ...otherErrors(), ...rejected.fieldErrors },
        rejection: rejected.rejection,
      });
      return false;
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }
  async function stepHistory(direction: 'undo' | 'redo'): Promise<boolean> {
    const before = stateRef.current;
    if (!before.workspace || running.current) return false;
    if (before.changes.length > 0 || before.integrationUnapplied) {
      setNotice({ tone: 'info', text: message('shell.reason.draft') });
      return false;
    }
    const available =
      direction === 'undo'
        ? Boolean(capabilitiesRef.current?.canUndo)
        : Boolean(capabilitiesRef.current?.canRedo);
    if (!available) return false;
    running.current = true;
    const activityKey = direction === 'undo' ? 'activity.undo' : 'activity.redo';
    patchState({
      busy: message(activityKey),
      notice: null,
      fieldErrors: {},
      rejection: null,
    });
    const generation = epoch.current;
    try {
      const result = await call(direction === 'undo' ? 'undo_workspace' : 'redo_workspace');
      if (generation !== epoch.current) return false;
      invalidateAfterEdit();
      if (!result.workspace.dirty) {
        markStage('save', 'done', message('workflow.stage.projectSaved'));
      }
      const current = stateRef.current;
      const objectIds = new Set(result.projection.objects.map((object) => object.objectId));
      const fieldIds = new Set(result.projection.fields.map((field) => field.fieldId));
      const sourceIds = new Set(result.projection.sources.map((source) => source.sourceId));
      const previousById = new Map(
        (current.projection?.objects ?? before.projection?.objects ?? []).map((object) => [
          object.objectId,
          object,
        ]),
      );
      let nextActiveObjectId: string | null = null;
      let cursor = current.activeObjectId;
      const visited = new Set<string>();
      while (cursor && !visited.has(cursor)) {
        visited.add(cursor);
        if (objectIds.has(cursor)) {
          nextActiveObjectId = cursor;
          break;
        }
        cursor = previousById.get(cursor)?.parentId ?? null;
      }
      const selectedIds = current.objectSelection.filter((id) => objectIds.has(id));
      if (nextActiveObjectId && !selectedIds.includes(nextActiveObjectId)) {
        selectedIds.push(nextActiveObjectId);
      }
      const nextActiveFieldId =
        current.activeFieldId && fieldIds.has(current.activeFieldId) ? current.activeFieldId : null;
      const nextActiveSourceId =
        current.activeSourceId && sourceIds.has(current.activeSourceId)
          ? current.activeSourceId
          : null;
      const filteredTabs = current.tabs.filter(
        (tab) =>
          tab.kind !== 'source' || (tab.sourceId !== undefined && sourceIds.has(tab.sourceId)),
      );
      const nextTabs = filteredTabs.length ? filteredTabs : [{ kind: 'architecture' as const }];
      const activeStillOpen = nextTabs.some(
        (tab) =>
          tab.kind === current.activeDocument.kind &&
          tab.sourceId === current.activeDocument.sourceId,
      );
      const nextActiveDocument = activeStillOpen ? current.activeDocument : nextTabs[0];
      invalidateRefreshLanes(session, ['projection', 'assembly', 'gateway', 'lin', 'integration']);
      const coordinator = getRefreshCoordinator(session);
      const nextFp = result.projection.inputFingerprint || activeSessionFingerprint(session);
      if (nextFp) {
        coordinator.autoInspectedFingerprint = nextFp;
      }
      const nextDocKind = nextActiveDocument.kind;
      patchState({
        workspace: result.workspace,
        projection: result.projection,
        projectionStatus: 'ready',
        projectionError: null,
        memberProjectPath: result.projection.projectPath,
        assemblyProjection: null,
        assemblyProjectionStatus:
          nextDocKind === 'scheduling' ||
          nextDocKind === 'architecture' ||
          nextDocKind === 'testbench'
            ? 'loading'
            : 'idle',
        assemblyProjectionError: null,
        assemblyProjectionFingerprint: null,
        gatewayProjection: null,
        gatewayProjectionStatus: nextDocKind === 'communication' ? 'loading' : 'idle',
        gatewayProjectionError: null,
        gatewayProjectionFingerprint: null,
        linProjection: null,
        linProjectionStatus: 'idle',
        linProjectionError: null,
        linProjectionFingerprint: null,
        integrationSavePending: false,
        savePreview: null,
        generationPreview: null,
        changePreview: null,
        preparedChangeSet: null,
        remediationPreview: null,
        remediationPreviewError: null,
        applicationPreview: null,
        dbcDeltaOpen: false,
        dbcDeltaPreview: null,
        dbcDeltaPreviewInputs: null,
        dbcDeltaDiffPath: '',
        dbcAddPreview: null,
        dbcAddPreviewInputs: null,
        dbcAddPreviewRequest: null,
        dbcAddDiffPath: '',
        canChannelRemovalOpen: false,
        canChannelRemovalTarget: null,
        canChannelRemovalPreview: null,
        canChannelRemovalError: null,
        canChannelRemovalDiffPath: '',
        activeObjectId: nextActiveObjectId,
        activeFieldId: nextActiveFieldId,
        activeSourceId: nextActiveSourceId,
        treeRevealId: nextActiveObjectId,
        objectSelection: selectedIds,
        tabs: nextTabs,
        activeDocument: nextActiveDocument,
        // Always clear cached source XML before reloading so a read failure never leaves stale text.
        sourceText: null,
        integrationInspection: null,
        integrationIssues: [],
        integrationPreview: null,
      });
      if (nextActiveDocument.kind === 'source' && nextActiveDocument.sourceId) {
        try {
          const sourceText = await call('read_project_source', {
            sourceId: nextActiveDocument.sourceId,
          });
          if (generation !== epoch.current) return false;
          patchState({ sourceText, activeSourceId: nextActiveDocument.sourceId });
        } catch (error) {
          if (generation !== epoch.current) return false;
          setNotice({
            tone: 'error',
            text: composedMessage('workflow.error.readSource', { error: errorText(error) }),
          });
        }
      }
      if (
        result.workspace.integrationCandidate ||
        current.integrationInspection ||
        before.integrationInspection
      ) {
        const inspectSeq = ++coordinator.seq.integration;
        patchState({
          integrationInspection: null,
          integrationIssues: [],
          integrationPreview: null,
          integrationNotice: message('workflow.integration.rechecking'),
        });
        try {
          const report = await call('inspect_integration');
          if (generation !== epoch.current || coordinator.seq.integration !== inspectSeq)
            return false;
          acceptIntegration(report);
          setIntegrationNotice(
            report.description
              ? message(
                  result.workspace.dirty
                    ? 'workflow.integration.recheckedUnsaved'
                    : 'controller.integration.validated',
                )
              : message('controller.integration.failed'),
          );
        } catch (error) {
          if (
            isStaleSupersededError(error) ||
            generation !== epoch.current ||
            coordinator.seq.integration !== inspectSeq
          ) {
            return false;
          }
          const text = errorText(error);
          markStage('validate', 'failed', text);
          setIntegrationNotice(
            composedMessage('workflow.error.integrationRecheckRequired', { error: text }),
          );
          setNotice({
            tone: 'error',
            text: composedMessage('workflow.error.batchRecheck', { error: text }),
          });
        }
      }
      if (!stateRef.current.notice) {
        setNotice({
          tone: 'success',
          text: composedMessage(
            direction === 'undo' ? 'workflow.history.undone' : 'workflow.history.redone',
            { label: result.label },
          ),
        });
      }
      return true;
    } catch (error) {
      if (generation !== epoch.current) return false;
      setNotice({
        tone: 'error',
        text: composedMessage('controller.operation.failed', {
          label: message(activityKey),
          error: errorText(error),
        }),
        detail: errorText(error),
      });
      return false;
    } finally {
      if (generation === epoch.current) {
        running.current = false;
        setBusy(null);
      }
    }
  }

  function undoWorkspace(): Promise<boolean> {
    return stepHistory('undo');
  }

  function redoWorkspace(): Promise<boolean> {
    return stepHistory('redo');
  }

  return {
    stageChange,
    prepareChanges,
    applyChanges,
    applyField,
    discardChanges,
    cancelChangePreview,
    planDiagnosticFixes,
    applyRemediationPreview,
    cancelRemediationPreview,
    undoWorkspace,
    redoWorkspace,
  };
}
