import { expect, test, vi } from 'vitest';
import { createWorkbenchStore } from '../src/app/workbenchStore';

test('slice store notifies listeners only on real changes and preserves untouched slices', () => {
  const store = createWorkbenchStore();
  const listener = vi.fn();
  const unsubscribe = store.subscribe(listener);

  const projectBefore = store.getSlice('project');
  const shellBefore = store.getSlice('shell');

  // No-op patch does not notify listeners or replace slice references.
  store.patch({ toolWindow: shellBefore.toolWindow });
  expect(listener).not.toHaveBeenCalled();
  expect(store.getSlice('shell')).toBe(shellBefore);

  // Updating a shell field changes only the shell slice.
  store.patch({ toolWindow: 'problems' });
  expect(listener).toHaveBeenCalledTimes(1);
  expect(store.getSlice('shell').toolWindow).toBe('problems');
  expect(store.getSlice('project')).toBe(projectBefore);
  expect(store.getSnapshot().toolWindow).toBe('problems');

  unsubscribe();
  store.patch({ toolWindow: 'log' });
  expect(listener).toHaveBeenCalledTimes(1);
});
