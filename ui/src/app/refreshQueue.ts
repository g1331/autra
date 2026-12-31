import { composedMessage, isMessage, message } from '../i18n';
import type { Text } from '../i18n';
import type { ConfigurationChange, IntegrationInspection, ProjectProjection } from '../ipc/types';
import { reconcileUnconfiguredModuleHint } from '../features/views/model/moduleNavigation';
import { errorText } from '../shared/ui/forms';
import type { WorkbenchSession } from './session';
import type { InspectorFocusRequest } from './shellState';
import type { WorkbenchState } from './state';

export type RefreshLane = 'projection' | 'integration' | 'assembly' | 'gateway' | 'lin';

export interface LaneInFlight {
  epoch: number;
  fingerprint: string | null;
  seq: number;
  promise: Promise<unknown>;
}

export interface WorkspaceRefreshCoordinator {
  seq: Record<RefreshLane, number>;
  inFlight: Partial<Record<RefreshLane, LaneInFlight>>;
  resyncingMain: Map<RefreshLane, Omit<LaneInFlight, 'promise'>>;
  autoInspectedFingerprint: string | null;
  queueTail: Promise<void>;
}

export class StaleDeliverySupersededError extends Error {
  readonly superseded = true;

  constructor(message = 'Stale workspace refresh superseded by newer revision') {
    super(message);
    this.name = 'StaleDeliverySupersededError';
  }
}

export function isStaleSupersededError(error: unknown): error is StaleDeliverySupersededError {
  return (
    error instanceof StaleDeliverySupersededError ||
    (typeof error === 'object' &&
      error !== null &&
      'superseded' in error &&
      (error as { superseded?: unknown }).superseded === true)
  );
}

function hasLocalizedMessageKey(value: unknown, key: string): boolean {
  if (isMessage(value)) return value.key === key;
  if (Array.isArray(value)) return value.some((item) => hasLocalizedMessageKey(item, key));
  return false;
}

/**
 * Recognizes backend stale-delivery rejections both in raw `LocalizedText` form
 * (`backend.workbench.stale_delivery`) and in `WORKBENCH_CONTEXT` `PlanDiagnostic[]`
 * envelopes returned by `editing.rs` / `lib.rs:integration_failure`.
 */
export function isStaleDeliveryBackendError(error: unknown): boolean {
  if (hasLocalizedMessageKey(error, 'backend.workbench.stale_delivery')) {
    return true;
  }
  if (
    Array.isArray(error) &&
    error.length > 0 &&
    error.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        'code' in item &&
        (item as { code?: unknown }).code === 'WORKBENCH_CONTEXT' &&
        'message' in item &&
        hasLocalizedMessageKey(
          (item as { message?: unknown }).message,
          'backend.workbench.stale_delivery',
        ),
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Compares two `instance:revision` backend fingerprints from the same backend instance.
 * Returns true strictly when `candidate` is an older revision than `current`.
 */
export function isStrictlyOlderFingerprint(
  candidate: string | null | undefined,
  current: string | null | undefined,
): boolean {
  if (!candidate || !current || candidate === current) return false;
  const [candInst, candRevRaw] = candidate.split(':');
  const [currInst, currRevRaw] = current.split(':');
  if (!candInst || candInst !== currInst) return false;
  const candRev = Number(candRevRaw);
  const currRev = Number(currRevRaw);
  return Number.isFinite(candRev) && Number.isFinite(currRev) && candRev < currRev;
}

export function createWorkspaceRefreshCoordinator(): WorkspaceRefreshCoordinator {
  return {
    seq: {
      projection: 0,
      integration: 0,
      assembly: 0,
      gateway: 0,
      lin: 0,
    },
    inFlight: {},
    resyncingMain: new Map(),
    autoInspectedFingerprint: null,
    queueTail: Promise.resolve(),
  };
}

const fallbackCoordinators = new WeakMap<WorkbenchSession, WorkspaceRefreshCoordinator>();

export function getRefreshCoordinator(session: WorkbenchSession): WorkspaceRefreshCoordinator {
  if (session.refreshCoordinator) {
    return session.refreshCoordinator.current;
  }
  let coordinator = fallbackCoordinators.get(session);
  if (!coordinator) {
    coordinator = createWorkspaceRefreshCoordinator();
    fallbackCoordinators.set(session, coordinator);
  }
  return coordinator;
}

export function resetRefreshCoordinator(coordinator: WorkspaceRefreshCoordinator): void {
  const lanes: RefreshLane[] = ['projection', 'integration', 'assembly', 'gateway', 'lin'];
  for (const lane of lanes) {
    coordinator.seq[lane] += 1;
    delete coordinator.inFlight[lane];
  }
  coordinator.resyncingMain.clear();
  coordinator.autoInspectedFingerprint = null;
}

export function invalidateRefreshLanes(
  session: WorkbenchSession,
  lanes: readonly RefreshLane[],
): void {
  const coordinator = getRefreshCoordinator(session);
  for (const lane of lanes) {
    coordinator.seq[lane] += 1;
    delete coordinator.inFlight[lane];
  }
  if (lanes.includes('integration')) {
    coordinator.autoInspectedFingerprint = null;
  }
}

export function activeSessionFingerprint(session: WorkbenchSession): string | null {
  return (
    session.capabilitiesRef.current?.fingerprint ??
    session.stateRef.current.projection?.inputFingerprint ??
    null
  );
}

/**
 * Returns true strictly when `lane` already has an in-flight read matching both the
 * active session epoch and target fingerprint. Older in-flight reads from a previous
 * revision (e.g. R still pending when Ctrl+S advances to R+1) MUST NOT block R+1 (R4 #3).
 */
export function isLaneInFlightForCurrent(
  session: WorkbenchSession,
  lane: RefreshLane,
  fingerprint: string | null,
): boolean {
  const existing = getRefreshCoordinator(session).inFlight[lane];
  return Boolean(
    existing && existing.epoch === session.epoch.current && existing.fingerprint === fingerprint,
  );
}

// A forced retry owns this lane only until its main projection settles.
// A newer revision may already have started its own retry by then.
export function beginMainResync(session: WorkbenchSession, lane: RefreshLane) {
  const { seq, resyncingMain } = getRefreshCoordinator(session);
  const token = {
    epoch: session.epoch.current,
    fingerprint: activeSessionFingerprint(session),
    seq: ++seq[lane],
  };
  resyncingMain.set(lane, token);
  return () => {
    if (resyncingMain.get(lane)?.seq === token.seq) resyncingMain.delete(lane);
  };
}

export function isMainResyncCurrent(
  session: WorkbenchSession,
  lane: RefreshLane,
  fingerprint: string,
) {
  const { seq, resyncingMain } = getRefreshCoordinator(session);
  const token = resyncingMain.get(lane);
  return (
    token?.epoch === session.epoch.current &&
    token.fingerprint === fingerprint &&
    token.seq === seq[lane]
  );
}

export function isMainProjectionMismatched(session: WorkbenchSession): boolean {
  const capFp = session.capabilitiesRef.current?.fingerprint ?? null;
  const projFp = session.stateRef.current.projection?.inputFingerprint ?? null;
  return Boolean(capFp && projFp !== capFp);
}

export function reconcileInspectorFocusRequest(
  request: InspectorFocusRequest | null,
  projection: ProjectProjection | null,
  activeObjectId: string | null,
  changes: readonly ConfigurationChange[],
): InspectorFocusRequest | null {
  if (!request || !projection || !Array.isArray(projection.objects)) return null;
  const target = projection.objects.find((object) => object.objectId === request.objectId);
  if (!target || activeObjectId !== request.objectId) return null;
  if (request.kind === 'creation') {
    const exists = changes.some(
      (change) => change.op === 'create-instance' && change.changeId === request.changeId,
    );
    return exists ? request : null;
  }
  return target.writable ? request : null;
}

export function reconcileProjectionSelection(
  current: WorkbenchState,
  projection: ProjectProjection,
): Partial<WorkbenchState> {
  if (!Array.isArray(projection.objects)) {
    return {
      projection,
      memberProjectPath: projection.projectPath ?? current.memberProjectPath,
      projectionStatus: 'ready',
      projectionError: null,
      unconfiguredModuleHint: null,
      inspectorFocusRequest: null,
    };
  }
  const objectIds = new Set(projection.objects.map((object) => object.objectId));
  const fieldIds = new Set((projection.fields ?? []).map((item) => item.fieldId));
  const sourceIds = new Set((projection.sources ?? []).map((item) => item.sourceId));
  const activeObjectId =
    current.activeObjectId && objectIds.has(current.activeObjectId) ? current.activeObjectId : null;
  const activeFieldId =
    current.activeFieldId && fieldIds.has(current.activeFieldId) ? current.activeFieldId : null;
  const activeSourceId =
    current.activeSourceId && sourceIds.has(current.activeSourceId) ? current.activeSourceId : null;
  const objectSelection = (current.objectSelection ?? []).filter((id) => objectIds.has(id));
  if (activeObjectId && !objectSelection.includes(activeObjectId)) {
    objectSelection.push(activeObjectId);
  }
  const filteredTabs = (current.tabs ?? []).filter(
    (tab) => tab.kind !== 'source' || (tab.sourceId !== undefined && sourceIds.has(tab.sourceId)),
  );
  const nextTabs = filteredTabs.length ? filteredTabs : [{ kind: 'architecture' as const }];
  const activeDoc = current.activeDocument;
  const activeStillOpen =
    activeDoc &&
    nextTabs.some((tab) => tab.kind === activeDoc.kind && tab.sourceId === activeDoc.sourceId);
  const nextActiveDocument = activeStillOpen ? activeDoc : nextTabs[0];
  const nextUnconfiguredModuleHint = reconcileUnconfiguredModuleHint(
    current.unconfiguredModuleHint ?? null,
    projection,
    current.integrationInspection ?? null,
    current.linProjection ?? null,
    current.linProjectionStatus ?? 'idle',
  );
  const nextInspectorFocusRequest = reconcileInspectorFocusRequest(
    current.inspectorFocusRequest ?? null,
    projection,
    activeObjectId,
    current.changes ?? [],
  );
  return {
    projection,
    memberProjectPath: projection.projectPath,
    projectionStatus: 'ready',
    projectionError: null,
    activeObjectId,
    activeFieldId,
    activeSourceId,
    objectSelection,
    unconfiguredModuleHint: nextUnconfiguredModuleHint,
    inspectorFocusRequest: nextInspectorFocusRequest,
    ...(current.tabs ? { tabs: nextTabs, activeDocument: nextActiveDocument } : {}),
  };
}

export type MainProjectionSyncOutcome =
  | { status: 'ok'; projection: ProjectProjection }
  | { status: 'superseded' }
  | { status: 'error'; error: Text };

/**
 * Ensures the main `project_projection` is aligned with `capabilitiesRef.current.fingerprint`
 * before a forced derived-projection retry runs (P1-1). Never re-invokes any write command.
 */
export async function ensureMainProjectionSynced(
  session: WorkbenchSession,
  options?: { force?: boolean },
): Promise<MainProjectionSyncOutcome> {
  const current = session.stateRef.current;
  const capFp = session.capabilitiesRef.current?.fingerprint ?? null;
  const projFp = current.projection?.inputFingerprint ?? null;
  const needsSync =
    Boolean(options?.force) ||
    current.projectionStatus === 'error' ||
    !current.projection ||
    Boolean(capFp && projFp !== capFp);
  if (!needsSync && current.projection) {
    return { status: 'ok', projection: current.projection };
  }
  if (!session.capabilitiesRef.current?.hasWorkspace) {
    return { status: 'superseded' };
  }
  const result = await runLaneRefresh<MainProjectionSyncOutcome | null>(
    session,
    'projection',
    async (ctx) => {
      session.patchState({ projectionStatus: 'loading', projectionError: null });
      try {
        const projection = await session.call('project_projection');
        if (!ctx.isCurrent()) return { status: 'superseded' };
        session.patchState(reconcileProjectionSelection(session.stateRef.current, projection));
        return { status: 'ok', projection };
      } catch (error) {
        if (isStaleSupersededError(error) || !ctx.isCurrent()) {
          return { status: 'superseded' };
        }
        const errText = errorText(error);
        session.patchState({ projectionStatus: 'error', projectionError: errText });
        return { status: 'error', error: errText };
      }
    },
    { force: options?.force },
  );
  return result ?? { status: 'superseded' };
}

/**
 * Triggers a single-flight `inspect_integration` pass for the currently synced revision
 * whenever an integration candidate has not yet been inspected on this fingerprint (e.g.
 * after a failed post-write `project_projection` recovers during a derived-view retry, P2-2).
 * Decoupled from whether the sibling derived read (`gateway`/`assembly`/`lin`) succeeds.
 */
export async function syncPendingIntegrationValidation(
  session: WorkbenchSession,
  acceptIntegration: (report: IntegrationInspection) => void,
): Promise<IntegrationInspection | null> {
  const current = session.stateRef.current;
  if (
    !session.capabilitiesRef.current?.hasWorkspace ||
    !current.workspace?.integrationCandidate ||
    current.integrationInspection !== null ||
    current.projectionStatus === 'loading' ||
    current.projectionStatus === 'error'
  ) {
    return null;
  }
  const coordinator = getRefreshCoordinator(session);
  const targetFp = activeSessionFingerprint(session);
  if (targetFp && coordinator.autoInspectedFingerprint === targetFp) {
    return null;
  }
  const label = message('activity.validate');
  return runLaneRefresh(
    session,
    'integration',
    async (ctx) => {
      if (ctx.fingerprint) {
        coordinator.autoInspectedFingerprint = ctx.fingerprint;
      }
      session.patchState({
        stages: {
          ...session.stateRef.current.stages,
          validate: {
            state: 'running',
            detail: composedMessage('controller.operation.running', { label }),
          },
        },
      });
      try {
        const report = await session.call('inspect_integration');
        if (!ctx.isCurrent()) return null;
        acceptIntegration(report);
        session.patchState({
          integrationNotice: message(
            report.description
              ? 'controller.integration.validated'
              : 'controller.integration.failed',
          ),
        });
        return report;
      } catch (error) {
        if (isStaleSupersededError(error) || !ctx.isCurrent()) return null;
        const detail = errorText(error);
        session.patchState({
          stages: {
            ...session.stateRef.current.stages,
            validate: { state: 'failed', detail },
          },
          integrationNotice: composedMessage('workflow.error.integrationRecheckRequired', {
            error: detail,
          }),
        });
        return null;
      }
    },
    { force: false },
  );
}

export function isRefreshCurrent(
  session: WorkbenchSession,
  lane: RefreshLane,
  generation: number,
  seq: number,
  expectedFingerprint: string | null,
): boolean {
  const coordinator = getRefreshCoordinator(session);
  if (generation !== session.epoch.current) return false;
  if (coordinator.seq[lane] !== seq) return false;
  if (lane === 'projection') {
    if (!session.capabilitiesRef.current?.hasWorkspace) return false;
  } else if (!session.stateRef.current.workspace) {
    return false;
  }
  const currentCapFp = session.capabilitiesRef.current?.fingerprint ?? null;
  if (expectedFingerprint && currentCapFp && currentCapFp !== expectedFingerprint) {
    return false;
  }
  if (lane !== 'projection') {
    const currentProjFp = session.stateRef.current.projection?.inputFingerprint ?? null;
    if (expectedFingerprint && currentProjFp && currentProjFp !== expectedFingerprint) {
      return false;
    }
  }
  return true;
}

export interface LaneRefreshContext {
  generation: number;
  seq: number;
  fingerprint: string | null;
  isCurrent: () => boolean;
}

/**
 * Coordinates single-flight / generation-gated reads on a refresh lane.
 * - Coalesces duplicate concurrent reads for the exact same `(epoch, fingerprint)` unless `force: true`.
 * - Tracks monotonic `seq` per lane so a late response from an older request or revision can never overwrite newer state.
 */
export function runLaneRefresh<T>(
  session: WorkbenchSession,
  lane: RefreshLane,
  executor: (ctx: LaneRefreshContext) => Promise<T>,
  options?: { force?: boolean; serialize?: boolean },
): Promise<T> {
  const coordinator = getRefreshCoordinator(session);
  const generation = session.epoch.current;
  const fingerprint = activeSessionFingerprint(session);

  const existing = coordinator.inFlight[lane];
  if (
    !options?.force &&
    existing &&
    existing.epoch === generation &&
    existing.fingerprint === fingerprint
  ) {
    return existing.promise as Promise<T>;
  }

  const seq = ++coordinator.seq[lane];
  const ctx: LaneRefreshContext = {
    generation,
    seq,
    fingerprint,
    isCurrent: () => isRefreshCurrent(session, lane, generation, seq, fingerprint),
  };

  const invokeExecutor = (): Promise<T> => {
    if (!ctx.isCurrent()) {
      return Promise.resolve(null as T);
    }
    return executor(ctx);
  };

  const rawPromise = options?.serialize
    ? coordinator.queueTail.then(invokeExecutor, invokeExecutor)
    : invokeExecutor();

  if (options?.serialize) {
    coordinator.queueTail = rawPromise.then(
      () => undefined,
      () => undefined,
    );
  }

  const tracked = rawPromise.finally(() => {
    if (coordinator.inFlight[lane]?.seq === seq) {
      delete coordinator.inFlight[lane];
    }
  });

  coordinator.inFlight[lane] = {
    epoch: generation,
    fingerprint,
    seq,
    promise: tracked,
  };

  return tracked;
}
