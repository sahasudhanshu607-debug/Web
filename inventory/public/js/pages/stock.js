/** Stock Management — restock, correct quantities, bulk restock. */

import {
  h,
  svgIcon,
  money,
  num,
  debounce,
  relativeTime,
  stockClass,
  statusBadge,
} from '../core/dom.js';
import { api } from '../core/api.js';
import { state, emitDataChanged, onDataChanged } from '../core/store.js';
import { setPageChrome } from '../core/layout.js';
import {
  emptyState,
  errorText,
  notifyError,
  notifySuccess,
  confirmDialog,
  openModal,
  pageHeader,
  productThumb,
  statTile,
} from '../core/ui.js';

export async function stockView({ outlet }) {
  setPageChrome({ title: 'Stock Management', subtitle: 'Restock and correct quantities' });

  let data = { products: [], totals: {} };
  const bulk = new Map(); // productId -> { quantity, note }

  const searchInput = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Find a product to restock…',
    'aria-label': 'Find product',
    'data-global-search': '',
  });

  const totalsHost = h('div', { class: 'stat-grid' });
  const tableHost = h('div', { 'aria-live': 'polite' });
  const bulkBar = h('div', { class: 'card', hidden: true });
  const noticeHost = h('div');

  const toolbar = h(
    'div',
    { class: 'toolbar' },
    h('div', { class: 'search' }, svgIcon('search', 17), searchInput),
    h('div', { class: 'spacer' }),
    h(
      'button',
      {
        class: 'btn',
        type: 'button',
        on: {
          click: () => {
            bulk.clear();
            paint();
            notifySuccess('Bulk selection cleared.', 'Reset');
          },
        },
      },
      svgIcon('refresh', 16),
      'Clear selection',
    ),
    h(
      'button',
      { class: 'btn btn--primary', type: 'button', on: { click: openBulkRestock } },
      svgIcon('truck', 16),
      'Bulk restock',
    ),
  );

  const page = h(
    'div',
    { class: 'page' },
    pageHeader({
      title: 'Stock Management',
      subtitle: 'Add received stock or correct counts. Every change writes a dated history entry.',
      actions: [h('a', { class: 'btn', href: '#/stock-history' }, svgIcon('history', 16), 'Stock history')],
    }),
    noticeHost,
    totalsHost,
    bulkBar,
    h('div', { class: 'card' }, toolbar, tableHost),
  );

  outlet.replaceChildren(page);

  async function load({ quiet = false } = {}) {
    if (!quiet) {
      tableHost.replaceChildren(
        h(
          'div',
          { class: 'card-body' },
          Array.from({ length: 6 }, () => h('div', { class: 'skeleton skeleton-line', style: { height: '36px' } })),
        ),
      );
    }
    try {
      data = await api.stockOverview({ q: searchInput.value.trim() });
      paint();
    } catch (error) {
      tableHost.replaceChildren(
        emptyState({
          icon: 'wifiOff',
          title: 'Could not load stock',
          message: errorText(error),
          action: h('button', { class: 'btn', on: { click: () => load() } }, 'Retry'),
        }),
      );
    }
  }

  function paint() {
    const totals = data.totals || {};
    totalsHost.replaceChildren(
      statTile({ label: 'Products', value: num(totals.products || 0), icon: 'box', foot: h('span', null, 'In the catalogue') }),
      statTile({ label: 'Units on hand', value: num(totals.units || 0), icon: 'package', foot: h('span', null, 'Sum of all stock') }),
      statTile({ label: 'Stock value', value: money(totals.value || 0, state.currency), icon: 'chart', foot: h('span', null, 'At purchase price') }),
      statTile({
        label: 'Needs restock',
        value: num((totals.low || 0) + (totals.out || 0)),
        icon: 'alert',
        tone: totals.low || totals.out ? 'warn' : 'good',
        foot: h('span', null, `${num(totals.low || 0)} low · ${num(totals.out || 0)} out of stock`),
      }),
    );

    if (!data.products.length) {
      tableHost.replaceChildren(
        emptyState({
          icon: 'package',
          title: 'No products to show',
          message: 'Add products first, then restock them here.',
          action: h('a', { class: 'btn btn--primary', href: '#/products/new' }, svgIcon('plus', 16), 'Add product'),
        }),
      );
      paintBulkBar();
      return;
    }

    tableHost.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'data' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', { text: 'Product' }),
              h('th', { text: 'Producer' }),
              h('th', { class: 'num', text: 'Stock' }),
              h('th', { class: 'num', text: 'Min' }),
              h('th', { text: 'Status' }),
              h('th', { class: 'num', text: 'Restock qty' }),
              h('th', { text: 'Note' }),
              h('th', { class: 'actions-cell', text: 'Actions' }),
            ),
          ),
          h(
            'tbody',
            null,
            data.products.map((product) => {
              const input = h('input', {
                class: 'input',
                type: 'number',
                min: '1',
                placeholder: 'Qty',
                style: { width: '88px' },
                'aria-label': `Restock quantity for ${product.name}`,
                on: {
                  input: () => {
                    const value = Number(input.value);
                    if (Number.isInteger(value) && value > 0) bulk.set(product.id, { quantity: value, note: noteInput.value });
                    else bulk.delete(product.id);
                    paintBulkBar();
                  },
                },
              });
              const noteInput = h('input', {
                class: 'input',
                placeholder: 'Note',
                style: { 'min-width': '130px' },
                'aria-label': `Restock note for ${product.name}`,
                on: {
                  input: () => {
                    const entry = bulk.get(product.id);
                    if (entry) entry.note = noteInput.value;
                  },
                },
              });
              const row = h(
                'tr',
                null,
                h(
                  'td',
                  null,
                  h(
                    'a',
                    { class: 'cell-product', href: `#/product/${product.id}`, style: { 'text-decoration': 'none', color: 'inherit' } },
                    productThumb(product, 38),
                    h(
                      'span',
                      null,
                      h('span', { class: 'cell-product-name', text: product.name }),
                      h('span', { class: 'cell-product-sub', text: product.sku }),
                    ),
                  ),
                ),
                h('td', { class: 'small', text: product.producer || '—' }),
                h(
                  'td',
                  { class: 'num' },
                  h('strong', { text: num(product.stock) }),
                  h(
                    'div',
                    { class: `stock-meter ${stockClass(product.stock, product.minStock)}`, style: { width: '64px', 'margin-left': 'auto' } },
                    h('i', { style: { width: `${Math.min(100, Math.round((product.stock / Math.max(product.minStock * 3, 1)) * 100))}%` } }),
                  ),
                ),
                h('td', { class: 'num small muted', text: String(product.minStock) }),
                h('td', null, statusBadge(product)),
                h('td', { class: 'num' }, input),
                h('td', null, noteInput),
                h(
                  'td',
                  { class: 'actions-cell' },
                  h(
                    'button',
                    {
                      class: 'btn btn--sm btn--primary',
                      type: 'button',
                      on: {
                        click: async (event) => {
                          const value = Number(input.value);
                          if (!Number.isInteger(value) || value <= 0) {
                            input.focus();
                            notifyError('Enter the quantity received (whole number).', 'Quantity needed');
                            return;
                          }
                          const button = event.currentTarget;
                          button.classList.add('is-loading');
                          button.disabled = true;
                          try {
                            const updated = await api.addStock(product.id, { action: 'add', quantity: value, note: noteInput.value });
                            notifySuccess(`${value} pcs added — ${updated.name} now has ${updated.stock}.`, 'Stock updated');
                            bulk.delete(product.id);
                            emitDataChanged({ type: 'stock', productId: product.id });
                            load({ quiet: true });
                          } catch (error) {
                            notifyError(errorText(error), 'Could not add stock');
                            button.classList.remove('is-loading');
                            button.disabled = false;
                          }
                        },
                      },
                    },
                    svgIcon('plus', 14),
                    'Add',
                  ),
                  h(
                    'button',
                    {
                      class: 'btn btn--sm',
                      type: 'button',
                      title: 'Set exact stock count',
                      'aria-label': `Correct stock for ${product.name}`,
                      on: { click: () => openCorrectModal(product) },
                    },
                    svgIcon('edit', 14),
                  ),
                ),
              );
              row.dataset.productId = String(product.id);
              return row;
            }),
          ),
        ),
      ),
    );
    paintBulkBar();
  }

  function paintBulkBar() {
    if (!bulk.size) {
      bulkBar.hidden = true;
      return;
    }
    const entries = [...bulk.entries()];
    let totalUnits = 0;
    for (const [, entry] of entries) totalUnits += entry.quantity;
    const productName = (id) => data.products.find((p) => p.id === id)?.name || `#${id}`;
    bulkBar.hidden = false;
    bulkBar.replaceChildren(
      h(
        'div',
        { class: 'card-head' },
        h('h3', { text: `Bulk restock · ${entries.length} product${entries.length === 1 ? '' : 's'} · ${num(totalUnits)} units` }),
        h('span', { class: 'spacer' }),
        h(
          'button',
          {
            class: 'btn btn--primary btn--sm',
            type: 'button',
            on: { click: openBulkRestock },
          },
          svgIcon('check', 15),
          'Review & apply',
        ),
      ),
      h(
        'div',
        { class: 'card-body', style: { display: 'flex', gap: '6px', 'flex-wrap': 'wrap' } },
        entries.map(([id, entry]) => h('span', { class: 'chip is-active' }, `${productName(id)} · +${entry.quantity}`)),
      ),
    );
  }

  function openBulkRestock() {
    if (!bulk.size) {
      notifyError('Type a restock quantity against at least one product first.', 'Nothing selected');
      return;
    }
    const entries = [...bulk.entries()];
    const rowsPreview = entries.map(([id, entry]) => ({
      id,
      name: data.products.find((p) => p.id === id)?.name || `#${id}`,
      quantity: entry.quantity,
      note: entry.note,
    }));

    const modal = openModal({
      title: 'Apply bulk restock',
      subtitle: 'One dated stock-history entry is written per product',
      body: h(
        'div',
        { class: 'stack' },
        h(
          'div',
          { class: 'table-wrap', style: { border: '1px solid var(--line)', 'border-radius': '10px' } },
          h(
            'table',
            { class: 'data' },
            h('thead', null, h('tr', null, h('th', { text: 'Product' }), h('th', { class: 'num', text: 'Add' }), h('th', { text: 'Note' }))),
            h('tbody', null, rowsPreview.map((row) => h('tr', null, h('td', { text: row.name }), h('td', { class: 'num', text: `+${row.quantity}` }), h('td', { class: 'small muted', text: row.note || 'Bulk restock' })))),
          ),
        ),
        h('p', { class: 'small muted', text: 'Products that fall below their minimum will trigger an alert. Restocking above the threshold clears existing alerts.' }),
      ),
      footer: [
        h('button', { class: 'btn', type: 'button', on: { click: () => modal.close() } }, 'Cancel'),
        h(
          'button',
          {
            class: 'btn btn--primary',
            type: 'button',
            on: {
              click: async (event) => {
                const button = event.currentTarget;
                button.classList.add('is-loading');
                button.disabled = true;
                try {
                  const result = await api.bulkRestock(
                    rowsPreview.map((row) => ({ productId: row.id, quantity: row.quantity, note: row.note })),
                  );
                  if (result.failed) {
                    notifyError(`${result.applied} applied, ${result.failed} failed. Check each product.`, 'Partial restock');
                  } else {
                    notifySuccess(`${result.applied} product${result.applied === 1 ? '' : 's'} restocked.`, 'Stock updated');
                  }
                  modal.close();
                  bulk.clear();
                  emitDataChanged({ type: 'stock' });
                  load({ quiet: true });
                } catch (error) {
                  notifyError(errorText(error), 'Bulk restock failed');
                  button.classList.remove('is-loading');
                  button.disabled = false;
                }
              },
            },
          },
          'Apply restock',
        ),
      ],
    });
  }

  function openCorrectModal(product) {
    const input = h('input', { class: 'input', type: 'number', min: '0', value: String(product.stock), 'aria-label': 'New stock quantity' });
    const note = h('input', { class: 'input', placeholder: 'Reason (stock count, damage, return…)', value: 'Physical count correction', 'aria-label': 'Reason' });
    const modal = openModal({
      title: 'Correct stock quantity',
      subtitle: `${product.name} · currently ${product.stock} pcs`,
      body: h(
        'div',
        { class: 'stack' },
        h('div', { class: 'form-grid form-grid--2' }, h('div', { class: 'field' }, h('label', { text: 'Actual stock on shelf' }), input), h('div', { class: 'field' }, h('label', { text: 'Reason' }), note)),
        h(
          'div',
          { class: 'notice notice--warn' },
          svgIcon('alert', 16),
          h('div', null, 'Use this after a physical count, for damage or returns. A stock-history entry records the exact correction.'),
        ),
      ),
      footer: [
        h('button', { class: 'btn', type: 'button', on: { click: () => modal.close() } }, 'Cancel'),
        h(
          'button',
          {
            class: 'btn btn--primary',
            type: 'button',
            on: {
              click: async (event) => {
                const button = event.currentTarget;
                button.classList.add('is-loading');
                button.disabled = true;
                try {
                  const updated = await api.addStock(product.id, { action: 'set', quantity: Number(input.value), note: note.value });
                  modal.close();
                  notifySuccess(`Stock set to ${updated.stock} pcs.`, 'Stock corrected');
                  emitDataChanged({ type: 'stock', productId: product.id });
                  load({ quiet: true });
                } catch (error) {
                  notifyError(errorText(error), 'Could not save');
                  button.classList.remove('is-loading');
                  button.disabled = false;
                }
              },
            },
          },
          'Save count',
        ),
      ],
    });
  }

  searchInput.addEventListener(
    'input',
    debounce(() => load({ quiet: true }), 220),
  );

  const unsubscribe = onDataChanged((detail) => {
    if (detail?.type === 'stock' || detail?.type === 'sale') load({ quiet: true });
  });

  await load();
  return () => unsubscribe();
}
