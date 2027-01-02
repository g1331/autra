import { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import type { Text } from '../../i18n';
import { invoke } from '../../ipc';
import type { ProjectProjection } from '../../ipc/types';
import { errorText } from '../../shared/ui/forms';
import { parseDbcExtractMetadataFromArxmlAsync } from './model';
import type { FrameDbcMeta, ParsedDbcExtractMetadata, SignalScalingMeta } from './model';

type ExtractSourceLoadEntry =
  | { status: 'loaded'; meta: ParsedDbcExtractMetadata }
  | { status: 'error'; error: Text; fingerprint: string };

const MAX_DBC_EXTRACT_CACHE_ENTRIES = 64;
const dbcExtractMetaCache = new Map<string, ParsedDbcExtractMetadata>();

function setCachedExtractMeta(key: string, meta: ParsedDbcExtractMetadata): void {
  if (dbcExtractMetaCache.has(key)) {
    dbcExtractMetaCache.delete(key);
  } else if (dbcExtractMetaCache.size >= MAX_DBC_EXTRACT_CACHE_ENTRIES) {
    const oldestKey = dbcExtractMetaCache.keys().next().value;
    if (oldestKey !== undefined) dbcExtractMetaCache.delete(oldestKey);
  }
  dbcExtractMetaCache.set(key, meta);
}

/** Clears the shared Extract ARXML DBC metadata cache (for isolated tests). */
export function clearDbcExtractMetaCache(): void {
  dbcExtractMetaCache.clear();
}

function isCandidateExtractSource(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith('.arxml') && (lower.includes('extract') || lower.includes('system'));
}

export type DbcExtractMetaResult = {
  scalingBySignal: Map<string, SignalScalingMeta>;
  /** Exact canonical `<I-SIGNAL>` AUTOSAR path -> metadata (never short-name fallbacks). */
  signalsByPath: Map<string, SignalScalingMeta>;
  frameMetaByFrame: Map<string, FrameDbcMeta>;
  /** Exact `<I-SIGNAL-I-PDU>/<I-SIGNAL-TO-I-PDU-MAPPING>` path -> unique `<I-SIGNAL>` path. */
  iSignalPathByMappingPath: Map<string, string>;
  extractMetaError: Text | null;
  extractMetaPending: boolean;
  retryExtractMeta: () => void;
};

/**
 * Shared Extract ARXML DBC metadata loader cached by `${sourceId}:${sha256}`.
 * Reused across CommunicationView and TestbenchView so jumping between views hits
 * the in-memory cache with zero duplicate IPC reads, while direct entry into either
 * view loads asynchronously with full cancellation guards across source changes and unmounts.
 */
export function useDbcExtractMeta(
  native: boolean,
  projection: ProjectProjection | null,
  options?: { initialDelayMs?: number },
): DbcExtractMetaResult {
  const initialDelayMs = options?.initialDelayMs ?? 260;
  const [extractSourceState, setExtractSourceState] = useState<
    Record<string, ExtractSourceLoadEntry>
  >({});
  const extractSourceStateRef = useRef<Record<string, ExtractSourceLoadEntry>>({});
  const [extractRetryNonce, setExtractRetryNonce] = useState(0);

  const extractSources = useMemo(() => {
    const sources = projection?.sources ?? [];
    if (!sources.length) return [];
    const candidates = sources.filter((src) => isCandidateExtractSource(src.path));
    return candidates.length
      ? candidates
      : sources.filter((src) => src.path.toLowerCase().endsWith('.arxml')).slice(0, 4);
  }, [projection?.sources]);

  useEffect(() => {
    if (!native || !projection || !extractSources.length) return;
    const projectionFp = projection.inputFingerprint;
    const currentState = extractSourceStateRef.current;
    const pendingSources = extractSources.filter((src) => {
      const cacheKey = `${src.sourceId}:${src.sha256}`;
      if (dbcExtractMetaCache.has(cacheKey)) return false;
      const existing = currentState[cacheKey];
      if (!existing) return true;
      if (existing.status === 'loaded') return false;
      // Scope failure records to the projection fingerprint so a newer revision (R+1)
      // automatically retries once even if the ARXML sha256 is unchanged, while same-revision
      // genuine failures stay manual-retry-only with no loop.
      return existing.fingerprint !== projectionFp;
    });
    if (!pendingSources.length) return;

    let cancelled = false;
    void (async () => {
      if (initialDelayMs > 0) {
        // Yield past freshly committed view paints before fetching and time-sliced parsing
        // of large Extract ARXML files begins.
        await new Promise<void>((resolve) => {
          setTimeout(resolve, initialDelayMs);
        });
        if (cancelled) return;
      }
      const updates: Record<string, ExtractSourceLoadEntry> = {};
      for (const src of pendingSources) {
        const cacheKey = `${src.sourceId}:${src.sha256}`;
        const cached = dbcExtractMetaCache.get(cacheKey);
        if (cached) {
          updates[cacheKey] = { status: 'loaded', meta: cached };
          continue;
        }
        try {
          const reply = await invoke('read_project_source', {
            fingerprint: projectionFp,
            sourceId: src.sourceId,
          });
          if (cancelled) return;
          // Yield a macrotask after IPC JSON deserialization of large Extract ARXML text
          // so WebKitGTK can deliver pending rAF/timer ticks before starting XML slicing.
          await new Promise<void>((resolve) => {
            setTimeout(resolve, 8);
          });
          if (cancelled) return;
          const xml = reply?.value ?? '';
          const parsed: ParsedDbcExtractMetadata = await parseDbcExtractMetadataFromArxmlAsync(
            xml,
            {
              budgetMs: 5,
              isCancelled: () => cancelled,
            },
          );
          if (cancelled) return;
          setCachedExtractMeta(cacheKey, parsed);
          updates[cacheKey] = { status: 'loaded', meta: parsed };
        } catch (error) {
          if (cancelled) return;
          updates[cacheKey] = {
            status: 'error',
            error: errorText(error),
            fingerprint: projectionFp,
          };
        }
      }
      if (!cancelled && Object.keys(updates).length) {
        // Yield before committing React transition so the final XML slice never shares a
        // main-thread turn with view re-render and model rebuild.
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 8);
        });
        if (cancelled) return;
        startTransition(() => {
          setExtractSourceState((prev) => {
            const next = { ...prev, ...updates };
            extractSourceStateRef.current = next;
            return next;
          });
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [native, projection, extractSources, extractRetryNonce, initialDelayMs]);

  const retryExtractMeta = () => {
    const failedKeys = extractSources
      .map((src) => `${src.sourceId}:${src.sha256}`)
      .filter((key) => extractSourceStateRef.current[key]?.status === 'error');
    if (!failedKeys.length) return;
    setExtractSourceState((prev) => {
      const next = { ...prev };
      for (const key of failedKeys) delete next[key];
      extractSourceStateRef.current = next;
      return next;
    });
    setExtractRetryNonce((n) => n + 1);
  };

  const currentProjectionFpForExtract = projection?.inputFingerprint ?? '';
  const extractMetaError = useMemo<Text | null>(() => {
    if (!native || !projection) return null;
    for (const src of extractSources) {
      const cacheKey = `${src.sourceId}:${src.sha256}`;
      if (dbcExtractMetaCache.has(cacheKey)) continue;
      const entry = extractSourceState[cacheKey];
      if (entry?.status === 'error' && entry.fingerprint === currentProjectionFpForExtract) {
        return entry.error;
      }
    }
    return null;
  }, [native, projection, currentProjectionFpForExtract, extractSources, extractSourceState]);

  const extractMetaPending = Boolean(
    native &&
    projection &&
    extractSources.some((src) => {
      const cacheKey = `${src.sourceId}:${src.sha256}`;
      if (dbcExtractMetaCache.has(cacheKey)) return false;
      const entry = extractSourceState[cacheKey];
      if (!entry) return true;
      return entry.status === 'error' && entry.fingerprint !== currentProjectionFpForExtract;
    }),
  );

  const { scalingBySignal, signalsByPath, frameMetaByFrame, iSignalPathByMappingPath } =
    useMemo(() => {
      const mergedSignals = new Map<string, SignalScalingMeta>();
      const mergedSignalsByPath = new Map<string, SignalScalingMeta>();
      const mergedFrames = new Map<string, FrameDbcMeta>();
      const mergedMappings = new Map<string, string>();
      const conflictedMappings = new Set<string>();
      for (const src of extractSources) {
        const cacheKey = `${src.sourceId}:${src.sha256}`;
        const entry = extractSourceState[cacheKey];
        const hit =
          (entry?.status === 'loaded' ? entry.meta : undefined) ??
          dbcExtractMetaCache.get(cacheKey);
        if (!hit) continue;
        for (const [key, value] of hit.signals.entries()) mergedSignals.set(key, value);
        for (const [key, value] of hit.signalsByPath.entries()) {
          mergedSignalsByPath.set(key, value);
        }
        for (const [key, value] of hit.frames.entries()) mergedFrames.set(key, value);
        for (const [mappingPath, iSigPath] of hit.iSignalPathByMappingPath.entries()) {
          if (conflictedMappings.has(mappingPath)) continue;
          const prev = mergedMappings.get(mappingPath);
          if (prev === undefined) {
            mergedMappings.set(mappingPath, iSigPath);
          } else if (prev !== iSigPath) {
            mergedMappings.delete(mappingPath);
            conflictedMappings.add(mappingPath);
          }
        }
      }
      return {
        scalingBySignal: mergedSignals,
        signalsByPath: mergedSignalsByPath,
        frameMetaByFrame: mergedFrames,
        iSignalPathByMappingPath: mergedMappings,
      };
    }, [extractSources, extractSourceState]);

  return {
    scalingBySignal,
    signalsByPath,
    frameMetaByFrame,
    iSignalPathByMappingPath,
    extractMetaError,
    extractMetaPending,
    retryExtractMeta,
  };
}
