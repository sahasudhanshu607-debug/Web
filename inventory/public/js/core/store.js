/** Small shared state store + event bus for cross-page updates. */

const listeners = new Set();

export const state = {
  user: null,
  settings: null,
  summary: null,
  currency: 'INR',
  shopName: 'StockRoom',
  shopTimezone: 'Asia/Kolkata',
  lowStockCount: 0,
  online: navigator.onLine,
};

export function setState(patch) {
  Object.assign(state, patch);
  for (const fn of listeners) fn(state);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * Fired after any write so every visible page can refresh itself.
 * Uses a plain listener list + setTimeout rather than a DOM EventTarget so the
 * same code runs in browsers and in Node-based UI tests.
 */
const dataChangeHandlers = new Set();
export const emitDataChanged = (detail = {}) => {
  for (const handler of [...dataChangeHandlers]) {
    setTimeout(() => {
      try {
        handler(detail);
      } catch (error) {
        console.error('[store] data-changed handler failed', error);
      }
    }, 0);
  }
};
export const onDataChanged = (handler) => {
  dataChangeHandlers.add(handler);
  return () => dataChangeHandlers.delete(handler);
};
