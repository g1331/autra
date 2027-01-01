import type { Text } from '../i18n';

export type OperationLogEntry = {
  command: string;
  outcome: 'done' | 'failed' | 'not_applicable';
  detail: Text | null;
};

const SILENT_OPERATION_COMMANDS = new Set<string>([
  'workspace_view',
  'workbench_capabilities',
  'assembly_candidates',
  'diagnostic_defaults',
  'testbench_status',
  'verification_metrics',
  'take_pending_external_open',
  'prune_missing_recent_projects',
  'prepare_configuration_change',
  'plan_diagnostic_fixes',
  'inspect_dbc_import',
  'inspect_integration',
  'virtual_ecu_refresh_dtcs',
]);

/**
 * Returns true when an IPC command is an internal read-only query, projection refresh,
 * preview calculation, or background housekeeping call that should not clutter the
 * user-facing Activity Log on normal completion.
 */
export function isSilentOperationCommand(command: string): boolean {
  if (SILENT_OPERATION_COMMANDS.has(command)) return true;
  if (command.endsWith('_projection')) return true;
  if (command.startsWith('list_')) return true;
  if (command.startsWith('read_')) return true;
  if (command.startsWith('preview_')) return true;
  return false;
}

/**
 * Activity Log filter (F9): record user-initiated side-effect actions and real failures,
 * while suppressing internal read-only queries and background projections.
 */
export function shouldRecordOperationLog(
  command: string,
  outcome: 'done' | 'failed' | 'not_applicable',
): boolean {
  if (outcome === 'failed') return true;
  return !isSilentOperationCommand(command);
}
