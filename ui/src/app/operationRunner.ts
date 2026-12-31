import { composedMessage, isLocalizedText, message, ProductError } from '../i18n';
import type { Text } from '../i18n';
import { native } from '../ipc/native';
import type { PlanDiagnostic } from '../ipc/types';
import { rememberDialogOpener } from '../shared/ui/Dialog';
import { errorText, headline } from '../shared/ui/forms';
import {
  isExternalSdkDirectoryError,
  isExternalSdkOnlyDiagnostic,
} from '../features/delivery/externalSdkStatus';
import type { Stage, StageState } from '../features/delivery/stages';
import type { WorkbenchOperation } from './operation';
import type { WorkbenchSession } from './session';

export function isPlanDiagnostics(error: unknown): error is PlanDiagnostic[] {
  return (
    Array.isArray(error) &&
    error.length > 0 &&
    error.every(
      (issue: unknown) =>
        typeof issue === 'object' &&
        issue !== null &&
        'category' in issue &&
        typeof issue.category === 'string' &&
        ['input', 'unsupported', 'dependency', 'tool'].includes(issue.category) &&
        'code' in issue &&
        typeof issue.code === 'string' &&
        'file' in issue &&
        (issue.file === null || typeof issue.file === 'string') &&
        'object' in issue &&
        (issue.object === null || typeof issue.object === 'string') &&
        'message' in issue &&
        isLocalizedText(issue.message) &&
        'remedy' in issue &&
        isLocalizedText(issue.remedy),
    )
  );
}

const EXTERNAL_SOURCE_ERROR_KEYS = new Set([
  'backend.testbench.external_changes',
  'backend.arxml.persistence.application_source_externally_modified',
  'backend.arxml.persistence.project_manifest_externally_modified',
  'backend.arxml.persistence.stale_source_reimport_required',
  'backend.arxml.persistence.external_modification_overwrite_refused',
]);

export function isExternalSourceChangedError(error: unknown): boolean {
  if (isPlanDiagnostics(error) && error.some((issue) => issue.code === 'SOURCE_CHANGED')) {
    return true;
  }
  if (isLocalizedText(error)) {
    if (typeof error === 'object' && error !== null && !Array.isArray(error) && 'key' in error) {
      return EXTERNAL_SOURCE_ERROR_KEYS.has(error.key);
    }
    if (Array.isArray(error)) {
      return error.some((part) => isExternalSourceChangedError(part));
    }
  }
  return false;
}

export type RunOperation = <T>(
  operation: WorkbenchOperation,
  job: () => Promise<T>,
  onSuccess: (result: T) => void,
  stage?: Stage,
) => Promise<void>;

export function createOperationRunner(
  session: WorkbenchSession,
  refreshProjection: () => Promise<unknown>,
  markStage: (key: Stage, state: StageState, detail: Text) => void,
): RunOperation {
  const { running, epoch, stateRef, capabilitiesRef, pendingReplacement, field, patchState } =
    session;
  const setBusy = field('busy');
  const setNotice = field('notice');
  const setSettingsNotice = field('settingsNotice');
  const setIntegrationIssues = field('integrationIssues');
  const setIntegrationNotice = field('integrationNotice');
  const setIntegrationProcessing = field('integrationProcessing');

  function requireReady() {
    if (!native) throw new ProductError(message('controller.error.desktopRequired'));
    if (stateRef.current.changes.length)
      throw new ProductError(message('controller.error.batchDraft'));
  }

  async function run<T>(
    operation: WorkbenchOperation,
    job: () => Promise<T>,
    onSuccess: (result: T) => void,
    stage?: Stage,
  ) {
    const label = operation.label;
    if (running.current) return;
    rememberDialogOpener();
    const generation = epoch.current;
    const runInBatch = <R>(fn: () => R): R => (session.batchState ? session.batchState(fn) : fn());
    try {
      requireReady();
      running.current = true;
      runInBatch(() => {
        setBusy(label);
        if (stage === 'save') {
          patchState({ notice: null, savePreviewError: null });
        } else {
          setNotice(null);
        }
        if (stage)
          markStage(stage, 'running', composedMessage('controller.operation.running', { label }));
      });
      // Defer the mid-operation `applyCapabilities` notification inside `job()` so React
      // commits capabilities, `onSuccess` projection/dialog close, and `busy: null` atomically
      // in one render instead of flushing while preview dialogs are still mounted.
      if (session.deferCapabilitiesFlush) {
        session.deferCapabilitiesFlush.current = true;
      }
      const result = await job();
      if (session.deferCapabilitiesFlush) {
        session.deferCapabilitiesFlush.current = false;
      }
      if (generation !== epoch.current) {
        session.flushState?.();
        return;
      }
      let needsProjectionRefresh = false;
      runInBatch(() => {
        onSuccess(result);
        const currentFp = capabilitiesRef.current?.fingerprint ?? null;
        const projectionFresh =
          currentFp !== null && stateRef.current.projection?.inputFingerprint === currentFp;
        needsProjectionRefresh = Boolean(
          generation === epoch.current && capabilitiesRef.current?.hasWorkspace && !projectionFresh,
        );
        if (!needsProjectionRefresh && generation === epoch.current) {
          running.current = false;
          setBusy(null);
          setIntegrationProcessing(false);
        }
      });
      if (needsProjectionRefresh) {
        await refreshProjection();
      }
    } catch (error) {
      if (session.deferCapabilitiesFlush) {
        session.deferCapabilitiesFlush.current = false;
      }
      if (generation !== epoch.current) {
        session.flushState?.();
        return;
      }
      const text = errorText(error);
      const externalSdkOp = operation.kind === 'externalSdk';
      const diagnostics = isPlanDiagnostics(error) ? error : null;
      const realConfigDiagnostics = diagnostics
        ? externalSdkOp
          ? diagnostics.filter((issue) => !isExternalSdkOnlyDiagnostic(issue))
          : diagnostics
        : null;
      const shouldFocusExternalSdkInput = externalSdkOp && isExternalSdkDirectoryError(error);
      const errorNotice = {
        tone: 'error' as const,
        text: composedMessage('controller.operation.failed', { label, error: headline(error) }),
        detail: text,
        ...(shouldFocusExternalSdkInput ? { focusAction: 'external-sdk-input' as const } : {}),
        ...(stage === 'save' ? { persistent: true as const } : {}),
      };
      runInBatch(() => {
        if (stage === 'save') {
          const inSavePreview = Boolean(
            stateRef.current.savePreview || stateRef.current.integrationPreview,
          );
          patchState({
            notice: null,
            saveErrorNotice: errorNotice,
            ...(inSavePreview ? { savePreviewError: errorNotice } : {}),
          });
        } else {
          setNotice(errorNotice);
        }
        if (operation.kind === 'handoffImport') field('handoffImportOpen')(true);
        if (stateRef.current.settingsOpen) setSettingsNotice({ tone: 'error', text });
        if (
          stateRef.current.workspace?.integrationCandidate &&
          realConfigDiagnostics &&
          realConfigDiagnostics.length > 0
        ) {
          setIntegrationIssues(realConfigDiagnostics);
          setIntegrationNotice(
            operation.kind === 'integrationEdit'
              ? message('controller.integration.editRejected')
              : composedMessage('controller.operation.failedLabel', { label }),
          );
        }
        if (stage) markStage(stage, 'failed', text);
        // A background integration inspection also updates validation, but must not open the drawer.
        if (stage === 'validate') field('toolWindow')('problems');
        if (
          stateRef.current.savingForReplacement &&
          (operation.kind === 'savePreview' || stage === 'save')
        ) {
          pendingReplacement.current = null;
          patchState({ savingForReplacement: false, replacementReady: false });
        }
      });
    } finally {
      if (session.deferCapabilitiesFlush) {
        session.deferCapabilitiesFlush.current = false;
      }
      if (generation === epoch.current) {
        runInBatch(() => {
          running.current = false;
          setBusy(null);
          setIntegrationProcessing(false);
        });
      }
      session.flushState?.();
    }
  }

  return run;
}
