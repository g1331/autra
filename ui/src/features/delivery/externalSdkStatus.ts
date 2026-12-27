import { isLocalizedText, ProductError, type Text } from '../../i18n';
import type {
  ExternalSdkBuildReport,
  ExternalSdkProbeReport,
  PlanDiagnostic,
} from '../../ipc/types';
import { errorText, headline } from '../../shared/ui/forms';

export type ExternalSdkStatus =
  | 'unbound'
  | 'unprobed'
  | 'probe-failed'
  | 'release-confirmation'
  | 'probe-passed'
  | 'build-passed'
  | 'build-failed';

export type ExternalMcalArMinorValue = 4 | 7 | 10;

export function normalizeExternalMcalArMinor(
  value: number | null | undefined,
): ExternalMcalArMinorValue | null {
  return value === 4 || value === 7 || value === 10 ? value : null;
}

export function formatAutosarReleaseDisplay(
  releaseOrMinor: string | number | null | undefined,
): string | null {
  switch (String(releaseOrMinor ?? '').trim()) {
    case '4':
    case '4.4':
      return 'R4.4 (4.4)';
    case '7':
    case '4.7':
      return 'R21-11 (4.7)';
    case '10':
    case '4.10':
      return 'R24-11 (4.10)';
    default:
      return typeof releaseOrMinor === 'string' && releaseOrMinor.trim()
        ? releaseOrMinor.trim()
        : null;
  }
}

export type ExternalSdkFailureKind = 'directory' | 'context';

export type ExternalSdkProbeFailure = {
  kind?: ExternalSdkFailureKind;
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

export function isBuildProbeReleaseConflict(
  build: ExternalSdkBuildReport | null | undefined,
  probe?: ExternalSdkProbeReport | null,
): boolean {
  if (!build || build.passed || build.stage !== 'probe') return false;
  if (build.missingRequiredHeaders.length > 0) return false;
  if (probe?.autosarReleaseDiagnostic) return true;
  return /AUTOSAR|release|version|版本/i.test(build.summary);
}

/**
 * Unified status for the External Chip SDK check derived from the latest check report
 * (`build` when present, otherwise `probeError` / `probe`). Never lets a stale probe mask a
 * newer failed or passed build check, and cleanly distinguishes probe/release blocks from
 * configure/stage/build failures.
 */
export function deriveExternalSdkStatus(input: {
  directory: string;
  probe: ExternalSdkProbeReport | null;
  probeError: ExternalSdkProbeFailure | null;
  build?: ExternalSdkBuildReport | null;
}): ExternalSdkStatus {
  if (!input.directory.trim()) return 'unbound';
  if (input.build) {
    if (input.build.passed || input.build.stage === 'passed') return 'build-passed';
    if (input.build.stage === 'probe') {
      return isBuildProbeReleaseConflict(input.build, input.probe)
        ? 'release-confirmation'
        : 'probe-failed';
    }
    return 'build-failed';
  }
  if (input.probeError) {
    return input.probeError.kind === 'context' ? 'build-failed' : 'probe-failed';
  }
  if (input.probe) {
    if (input.probe.readyForConfigOnlyBuild) return 'probe-passed';
    if (
      input.probe.missingRequiredHeaders.length === 0 &&
      Boolean(input.probe.autosarReleaseDiagnostic)
    ) {
      return 'release-confirmation';
    }
    return 'probe-failed';
  }
  return 'unprobed';
}

export function isExternalSdkOnlyDiagnostic(issue: PlanDiagnostic): boolean {
  return issue.category === 'tool' || issue.code.startsWith('EXTERNAL_SDK_');
}

export function hasRealConfigBlockingDiagnostics(error: unknown): error is PlanDiagnostic[] {
  return isPlanDiagnosticList(error) && error.some((issue) => !isExternalSdkOnlyDiagnostic(issue));
}

const CANCELLED_MESSAGE_KEYS = new Set([
  'backend.execution.owner_cancelled',
  'backend.execution.cancelled_before_release',
  'backend.workbench.operation_cancelled',
]);

export function isExternalSdkCancelledError(error: unknown): boolean {
  if (error instanceof ProductError) {
    return isExternalSdkCancelledError(error.text);
  }
  if (isPlanDiagnosticList(error)) {
    return error.some(
      (issue) => /CANCEL/i.test(issue.code) || isExternalSdkCancelledError(issue.message),
    );
  }
  if (isLocalizedText(error)) {
    if (typeof error === 'object' && error !== null && !Array.isArray(error) && 'key' in error) {
      if (CANCELLED_MESSAGE_KEYS.has(error.key)) return true;
      if (error.key === 'backend.execution.command_failed') {
        const status = String(error.params?.status ?? '').toLowerCase();
        if (status === 'cancelled') return true;
      }
      return false;
    }
    if (Array.isArray(error)) {
      return error.some((part) => isExternalSdkCancelledError(part));
    }
  }
  return false;
}

export function isExternalSdkDirectoryError(error: unknown): boolean {
  return (
    isPlanDiagnosticList(error) &&
    !isExternalSdkCancelledError(error) &&
    error.some((issue) => issue.code === 'EXTERNAL_SDK_DIRECTORY')
  );
}

export function buildExternalSdkProbeFailure(
  path: string,
  error: unknown,
  defaultKind: ExternalSdkFailureKind = 'directory',
): ExternalSdkProbeFailure {
  const detail = errorText(error);
  if (isPlanDiagnosticList(error) && error.length > 0) {
    const first = error[0];
    const isDirectoryError = error.some((issue) => issue.code === 'EXTERNAL_SDK_DIRECTORY');
    return {
      kind: isDirectoryError ? 'directory' : 'context',
      path,
      message: first.message,
      remedy: first.remedy ?? null,
      detail,
    };
  }
  return {
    kind: defaultKind,
    path,
    message: headline(error),
    remedy: null,
    detail,
  };
}
