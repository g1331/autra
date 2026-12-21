import { useCallback, useState } from 'react';

export function readPersistedCollapse(key: string, defaultExpanded = false): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return defaultExpanded;
    const saved = window.localStorage.getItem(key);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
    return defaultExpanded;
  } catch {
    return defaultExpanded;
  }
}

export function writePersistedCollapse(key: string, expanded: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, String(expanded));
  } catch {
    // Ignore storage quota or restricted storage errors.
  }
}

export function usePersistedCollapse(key: string, defaultExpanded = false) {
  const [expanded, setExpandedState] = useState<boolean>(() =>
    readPersistedCollapse(key, defaultExpanded),
  );

  const setExpanded = useCallback(
    (next: boolean | ((previous: boolean) => boolean)) => {
      setExpandedState((previous) => {
        const resolved = typeof next === 'function' ? next(previous) : next;
        writePersistedCollapse(key, resolved);
        return resolved;
      });
    },
    [key],
  );

  const toggle = useCallback(() => {
    setExpanded((previous) => !previous);
  }, [setExpanded]);

  return {
    expanded,
    collapsed: !expanded,
    setExpanded,
    toggle,
  };
}
