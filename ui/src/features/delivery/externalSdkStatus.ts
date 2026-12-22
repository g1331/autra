import { isLocalizedText, type Text } from '../../i18n';
import type { ExternalSdkProbeReport, PlanDiagnostic } from '../../ipc/types';
import { errorText, headline } from '../../shared/ui/forms';

export type ExternalSdkStatus = 'unbound' | 'unprobed' | 'probe-failed' | 'probe-passed';

export type ExternalSdkProbeFailure = {
  path: string;
  message: Text;
  remedy: Text | null;
  detail: Text;
};

function isPlanDiagnosticList(error: unknown): error is PlanDiagnostic[] {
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

/**
 * Honest 4-state probe-only status for the External Chip SDK seam.
 * Strictly reflects local directory/header probe status — never implies build or hardware pass,
 * and never treats a non-empty path string as verified.
 */
export function deriveExternalSdkStatus(input: {
  directory: string;
  probe: ExternalSdkProbeReport | null;
  probeError: ExternalSdkProbeFailure | null;
}): ExternalSdkStatus {
  if (!input.directory.trim()) return 'unbound';
  if (input.probeError) return 'probe-failed';
  if (input.probe) {
    return input.probe.readyForConfigOnlyBuild ? 'probe-passed' : 'probe-failed';
  }
  return 'unprobed';
}

export function isExternalSdkOnlyDiagnostic(issue: PlanDiagnostic): boolean {
  return issue.category === 'tool' || issue.code.startsWith('EXTERNAL_SDK_');
}

export function hasRealConfigBlockingDiagnostics(error: unknown): error is PlanDiagnostic[] {
  return isPlanDiagnosticList(error) && error.some((issue) => !isExternalSdkOnlyDiagnostic(issue));
}

export function buildExternalSdkProbeFailure(
  path: string,
  error: unknown,
): ExternalSdkProbeFailure {
  const detail = errorText(error);
  if (isPlanDiagnosticList(error) && error.length > 0) {
    const first = error[0];
    return {
      path,
      message: first.message,
      remedy: first.remedy ?? null,
      detail,
    };
  }
  return {
    path,
    message: headline(error),
    remedy: null,
    detail,
  };
}
