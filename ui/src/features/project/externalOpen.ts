import type { ExternalOpenRequest } from '../../ipc/types';

export type DroppedOpenRequest = ExternalOpenRequest | { kind: 'ldf'; paths: string[] };

function fileBaseName(filePath: string): string {
  const trimmed = filePath.trim().replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] ?? '';
}

export function isProjectManifestPath(filePath: string): boolean {
  const name = fileBaseName(filePath).toLowerCase();
  return (
    (name.endsWith('.autra') && name.length > '.autra'.length) || name === 'workbench-project.json'
  );
}

export function classifyDroppedPaths(paths: readonly string[]): DroppedOpenRequest | null {
  const cleaned = paths.map((item) => item.trim()).filter(Boolean);
  if (!cleaned.length) return null;

  const manifest = cleaned.find(isProjectManifestPath);
  if (manifest) {
    return { kind: 'project', paths: [manifest] };
  }

  const dbcPaths = cleaned.filter((item) => fileBaseName(item).toLowerCase().endsWith('.dbc'));
  if (dbcPaths.length) {
    return { kind: 'dbc', paths: dbcPaths };
  }

  const ldfPaths = cleaned.filter((item) => fileBaseName(item).toLowerCase().endsWith('.ldf'));
  if (ldfPaths.length) {
    return { kind: 'ldf', paths: ldfPaths };
  }

  const arxmlPaths = cleaned.filter((item) => fileBaseName(item).toLowerCase().endsWith('.arxml'));
  if (arxmlPaths.length) {
    return { kind: 'arxml', paths: arxmlPaths };
  }

  return null;
}

export function isExternalOpenRequest(value: unknown): value is DroppedOpenRequest {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  if (
    candidate.kind !== 'project' &&
    candidate.kind !== 'dbc' &&
    candidate.kind !== 'ldf' &&
    candidate.kind !== 'arxml'
  ) {
    return false;
  }
  return (
    Array.isArray(candidate.paths) &&
    candidate.paths.length > 0 &&
    candidate.paths.every((entry) => typeof entry === 'string' && entry.trim().length > 0)
  );
}
