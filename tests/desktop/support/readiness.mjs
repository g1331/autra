// A momentarily idle backend does not prove React's automatic inspection has
// started. This editor appears only after its successful reply is accepted.
export function standardInspectionReady(document) {
  return Boolean(
    document.querySelector(
      '[aria-label="标准输入工作区"] .integration-fields label:first-child input:not(:disabled)',
    ),
  );
}

// Workspace tabs are published before the asynchronous object projection.
// Scenarios expecting object rows must observe their publication, not just tabs.
export function projectObjectsReady(document) {
  return Boolean(
    !document.querySelector('.start-page') &&
    document.querySelector('.document-tabs') &&
    document.querySelector('.tree-content [data-object-id]'),
  );
}

// Closing the confirmation starts a transaction; it does not publish its reply.
export function catalogResultReady(settings, count) {
  const accept = [...(settings?.querySelectorAll('button') ?? [])].find(
    (button) => button.textContent.trim() === '接纳扩展定义',
  );
  return Boolean(
    settings?.querySelectorAll('.catalog-row').length === count &&
    accept &&
    !accept.disabled &&
    accept.getAttribute('aria-disabled') !== 'true',
  );
}

// Radix Select triggers are <button role="combobox">; cmdk search inputs are
// <input role="combobox"> and must still use text entry instead of popover clicks.
export function isSelectTrigger(node) {
  return Boolean(node && node.tagName === 'BUTTON' && node.getAttribute('role') === 'combobox');
}

// Radix Popper mounts off-screen (translate(0, -200%)) for one frame before
// positioning; require a viewport-positioned select listbox before clicking.
export function findSelectOption(document, value) {
  const win = document.defaultView ?? globalThis;
  const viewWidth = win?.innerWidth ?? Infinity;
  const viewHeight = win?.innerHeight ?? Infinity;
  const listboxes = [...document.querySelectorAll('.select-content[role=listbox]')].filter(
    (box) => {
      if (!box.getClientRects().length || box.closest('[hidden]')) return false;
      const rect = box.getBoundingClientRect();
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.top >= 0 &&
        rect.left >= 0 &&
        rect.bottom <= viewHeight &&
        rect.right <= viewWidth
      );
    },
  );
  for (const listbox of listboxes) {
    const match = [...listbox.querySelectorAll('[role=option]')].find(
      (node) =>
        node.getClientRects().length > 0 &&
        !node.closest('[hidden]') &&
        node.getAttribute('aria-disabled') !== 'true' &&
        (node.getAttribute('data-select-option-value') === value ||
          node.textContent.trim() === value),
    );
    if (match) return match;
  }
  return null;
}

export function selectPopoverOpen(document) {
  return Boolean(document.querySelector('.select-content[role=listbox]'));
}

// Mirrors VirtualCodeViewer's splitSourceLines so desktop assertions compare
// rendered virtual rows against the exact lines of the source file.
export function splitSourceLines(text) {
  if (!text) return [''];
  const normalized = text.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

export function readVirtualCodeWindow(document, ariaLabel = '完整源原文') {
  const viewport = document?.querySelector?.(`[aria-label=${JSON.stringify(ariaLabel)}]`);
  if (!viewport) return null;
  const viewer = viewport.closest?.('[data-testid="virtual-code-viewer"]') ?? null;
  const meta = viewer?.querySelector?.('.vcv-meta')?.textContent?.trim() ?? null;
  const rows = [...viewport.querySelectorAll('.vcv-row')].map((row) => {
    const raw = row.querySelector?.('.vcv-code')?.textContent ?? '';
    return {
      line: Number(row.getAttribute?.('data-line') ?? row.dataset?.line),
      text: raw === '\u00a0' ? '' : raw,
    };
  });
  return { meta, rows };
}

export function virtualCodeWindowMatches(document, expectedLines, ariaLabel = '完整源原文') {
  const viewport = document?.querySelector?.(`[aria-label=${JSON.stringify(ariaLabel)}]`);
  if (!viewport || !Array.isArray(expectedLines) || expectedLines.length === 0) return false;
  const viewer = viewport.closest?.('[data-testid="virtual-code-viewer"]') ?? null;
  const meta = viewer?.querySelector?.('.vcv-meta')?.textContent?.trim() ?? null;
  if (meta !== `${expectedLines.length} 行`) return false;
  const rows = [...viewport.querySelectorAll('.vcv-row')];
  if (rows.length === 0) return false;
  let sawFirstLine = false;
  for (const row of rows) {
    const line = Number(row.getAttribute?.('data-line') ?? row.dataset?.line);
    if (!Number.isInteger(line) || line < 1 || line > expectedLines.length) return false;
    if (line === 1) sawFirstLine = true;
    const raw = row.querySelector?.('.vcv-code')?.textContent ?? '';
    const text = raw === '\u00a0' ? '' : raw;
    if (text !== expectedLines[line - 1]) return false;
  }
  return sawFirstLine;
}

export function findButton(root, text) {
  if (!root) return null;
  const nodes = [...root.querySelectorAll('button')].filter(
    (node) => node.getClientRects().length > 0 && !node.closest('[hidden]'),
  );
  return (
    nodes.find((node) => {
      const label = node.cloneNode(true);
      label.querySelectorAll('small,kbd,.tool-count').forEach((extra) => extra.remove());
      return label.textContent.trim() === text || node.getAttribute('aria-label') === text;
    }) ?? null
  );
}

// Returns true when every visible `.collapsible-grid` in `root` has finished
// its height transition (not mid-animation between 0fr and 1fr).
export function collapsiblesSettled(root) {
  if (!root?.querySelectorAll) return true;
  const panels = [...root.querySelectorAll('.collapsible-grid')];
  const enclosing = root.closest?.('.collapsible-grid');
  if (enclosing && !panels.includes(enclosing)) panels.unshift(enclosing);
  for (const panel of panels) {
    if (
      !panel.getClientRects().length ||
      panel.closest('[hidden]') ||
      panel.parentElement?.closest('.collapsible-grid[data-open="false"]')
    ) {
      continue;
    }
    if (
      typeof panel.getAnimations === 'function' &&
      panel.getAnimations().some((animation) => animation.playState === 'running')
    ) {
      return false;
    }
    const inner = panel.querySelector('.collapsible-grid-inner');
    if (!inner) continue;
    const height = inner.getBoundingClientRect().height;
    if (panel.dataset?.open === 'true') {
      if (panel.hasAttribute('inert')) return false;
      if (Math.abs(height - inner.scrollHeight) > 1) return false;
    } else if (height > 1) {
      return false;
    }
  }
  return true;
}

// Actionability and geometry stability check for real WebDriver pointer clicks:
// waits two consecutive animation frames after scrollIntoView and returns the
// viewport center only when the target is enabled, unobstructed at its center
// (`elementFromPoint`), stationary (<= 0.5px delta), and settled.
export async function stableClickPoint(resolveElement, doc = document, settledCheck = null) {
  const win = doc.defaultView ?? globalThis;
  const raf = () =>
    typeof win?.requestAnimationFrame === 'function'
      ? new Promise((resolve) => win.requestAnimationFrame(() => resolve()))
      : Promise.resolve();
  const isActionable = (element) =>
    Boolean(
      element &&
      !element.disabled &&
      element.getAttribute?.('aria-disabled') !== 'true' &&
      element.getClientRects().length > 0 &&
      !element.closest?.('[hidden], [inert]'),
    );
  const measure = () => {
    const element = resolveElement();
    if (!isActionable(element)) return null;
    if (settledCheck && !settledCheck(doc)) return null;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const viewWidth = win?.innerWidth ?? Infinity;
    const viewHeight = win?.innerHeight ?? Infinity;
    if (x < 0 || y < 0 || x >= viewWidth || y >= viewHeight) return null;
    if (typeof doc.elementFromPoint === 'function') {
      const hit = doc.elementFromPoint(x, y);
      if (!hit || (hit !== element && !element.contains?.(hit))) return null;
    }
    return { x, y, left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  };

  const initial = resolveElement();
  if (!isActionable(initial)) return null;
  if (settledCheck && !settledCheck(doc)) return null;
  initial.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  await raf();
  const first = measure();
  if (!first) return null;
  await raf();
  const second = measure();
  if (!second) return null;
  if (
    Math.abs(first.left - second.left) > 0.5 ||
    Math.abs(first.top - second.top) > 0.5 ||
    Math.abs(first.width - second.width) > 0.5 ||
    Math.abs(first.height - second.height) > 0.5
  ) {
    return null;
  }
  return { x: second.x, y: second.y };
}

// Serialized into the WebView; keep synchronous predicates and their DOM
// evidence in one turn, and preserve the existing await for async predicates.
export async function sampleDomQuery(expression, fnArgs) {
  let value = (0, eval)(expression);
  if (Array.isArray(fnArgs)) value = value(...fnArgs);
  if (value && typeof value.then === 'function') value = await value;
  const point =
    value && typeof value === 'object' && typeof value.x === 'number' && typeof value.y === 'number'
      ? { x: value.x, y: value.y }
      : undefined;
  return {
    value: Boolean(value),
    ...(point ? { point } : {}),
    at: Date.now(),
    uiOperation: document.querySelector('#operation-status')?.textContent ?? null,
    statuses: [...document.querySelectorAll('[role=status]')].map((node) => node.textContent),
    editors: [...document.querySelectorAll('.integration-fields input')].map((node) => ({
      label: node.closest('label')?.textContent,
      disabled: node.disabled,
      value: node.value,
    })),
  };
}
