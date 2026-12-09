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
    (button) => button.textContent.trim() === '接纳扩展定义…',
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

export function findButton(root, text) {
  if (!root) return null;
  const nodes = [...root.querySelectorAll('button')].filter(
    (node) => node.getClientRects().length > 0 && !node.closest('[hidden]'),
  );
  return (
    nodes.find((node) => {
      const label = node.cloneNode(true);
      label.querySelectorAll('small,kbd').forEach((extra) => extra.remove());
      return label.textContent.trim() === text || node.getAttribute('aria-label') === text;
    }) ?? null
  );
}

// Serialized into the WebView; keep synchronous predicates and their DOM
// evidence in one turn, and preserve the existing await for async predicates.
export async function sampleDomQuery(expression, fnArgs) {
  let value = (0, eval)(expression);
  if (Array.isArray(fnArgs)) value = value(...fnArgs);
  if (value && typeof value.then === 'function') value = await value;
  return {
    value: Boolean(value),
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
