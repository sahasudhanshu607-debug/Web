/** Low Stock — live watchlist of everything below its minimum, with quick restock. */

import { h, svgIcon, num, money, relativeTime, statusBadge } from '../core/dom.js';
import { api } from '../core/api.js';
import { state, emitDataChanged, onDataChanged } from '../core/store.js';
import { setPageChrome, updateLowBadge } from '../core/layout.js';
import { emptyState, errorText, openModal, notifyError, notifySuccess, pageHeader, productThumb, statTile } from '../core/ui.js';

export async function lowStockView({ outlet }) {
  setPageChrome({ title: 'Low Stock', subtitle: 'Products at or below their minimum' });

  const listHost = h('div');
  const totalsHost = h('div');

  outlet.replaceChildren(
    h(
      'div',
      { class: 'page' },
      pageHeader({
        title: 'Low Stock',
        subtitle:
          'Every product whose stock has dropped below its minimum level. StockRoom keeps this list up to date on its own — no messages are sent.',
        actions: [
          h(
            'button',
            { class: 'btn', type: 'button', on: { click: (event) => reload(event) } },
            svgIcon('refresh', 16),
            'Refresh',
          ),
          h(
            'button',
            {
              class: 'btn btn--primary',
              type: 'button',
              on: { click: (event) => restockAllLow(event) },
            },
            svgIcon('truck', 16),
            'Restock all',
          ),
        ],
      }),
      totalsHost,
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'card-head' },
          h('h3', { text: 'Below minimum' }),
          h('a', { class: 'link-btn small', href: '/api/reports/low-stock.csv' }, 'Export CSV'),
        ),
        listHost,
      ),
    ),
  );

  async function load() {
    let data;
    try {
      data = await api.lowStock();
    } catch (error) {
      listHost.replaceChildren(
        emptyState({ icon: 'wifiOff', title: 'Could not load low stock', message: errorText(error) }),
      );
      return;
    }

    updateLowBadge(data.totals.low);
    totalsHost.replaceChildren(
      h(
        'div',
        { class: 'stat-grid' },
        statTile({ label: 'Products below minimum', value: num(data.totals.low), icon: 'alert', tone: data.totals.low ? 'warn' : 'good' }),
        statTile({ label: 'Out of stock', value: num(data.totals.out), icon: 'box', tone: data.totals.out ? 'warn' : 'good' }),
        statTile({ label: 'Units short', value: num(data.totals.unitsShort), icon: 'package' }),
        statTile({ label: 'Stock value at risk', value: money(data.totals.value, state.currency), icon: 'chart' }),
      ),
    );

    if (!data.lowStock.length) {
      listHost.replaceChildren(
        emptyState({
          icon: 'shield',
          title: 'Everything is stocked',
          message: `No product is below its minimum stock level (default ${data.thresholdDefault} pieces).`,
          action: h('a', { class: 'btn btn--sm', href: '#/products' }, 'Browse products'),
        }),
      );
      return;
    }

    listHost.replaceChildren(
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'data' },
          h(
            'thead',
            null,
            h('tr', null, ['Product', 'Stock', 'Minimum', 'Units short', 'Status', 'Updated', ''].map(
              (label, index) => h('th', { class: index >= 1 && index <= 3 ? 'num' : '' , text: label }),
            )),
          ),
          h(
            'tbody',
            null,
            data.lowStock.map((product) =>
              h(
                'tr',
                null,
                h(
                  'td',
                  null,
                  h(
                    'div',
                    { class: 'cell-product' },
                    productThumb(product, 36),
                    h(
                      'div',
                      null,
                      h('a', { class: 'cell-product-name', href: `#/product/${product.id}`, text: product.name }),
                      h('span', { class: 'cell-product-sub', text: `${product.sku} · ${product.producer || 'No producer'}` }),
                    ),
                  ),
                ),
                h('td', { class: 'num' }, h('strong', { text: num(product.stock) })),
                h('td', { class: 'num', text: num(product.minStock) }),
                h('td', { class: 'num', text: num(Math.max(product.minStock - product.stock, 0)) }),
                h('td', null, statusBadge(product)),
                h('td', { class: 'muted small', text: relativeTime(product.updatedAt) }),
                h(
                  'td',
                  { class: 'actions-cell' },
                  h(
                    'button',
                    { class: 'btn btn--sm btn--primary', type: 'button', on: { click: () => restock(product) } },
                    svgIcon('plus', 14),
                    'Restock',
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  function restock(product) {
    const suggested = Math.max(product.minStock - product.stock, product.minStock, 1);
    const input = h('input', {
      class: 'input',
      id: 'restock-qty',
      type: 'number',
      min: '1',
      step: '1',
      value: String(suggested),
      'aria-label': 'Quantity to add',
    });
    const note = h('input', { class: 'input', id: 'restock-note', placeholder: 'Optional note (e.g. supplier bill)', 'aria-label': 'Restock note' });
    const error = h('div', { class: 'form-error', hidden: true, role: 'alert' });
    const submit = h('button', { class: 'btn btn--primary', type: 'button' }, svgIcon('truck', 16), 'Add stock');

    const modal = openModal({
      title: `Restock ${product.name}`,
      subtitle: `Currently ${product.stock} in stock · minimum ${product.minStock}`,
      body: h(
        'div',
        { class: 'stack' },
        error,
        h('div', { class: 'field' }, h('label', { for: 'restock-qty', text: 'Quantity to add' }), input),
        h('div', { class: 'field' }, h('label', { for: 'restock-note', text: 'Note' }), note),
      ),
      footer: [
        h('button', { class: 'btn', type: 'button', on: { click: () => modal.close() } }, 'Cancel'),
        submit,
      ],
    });

    submit.addEventListener('click', async () => {
      const quantity = Number(input.value);
      if (!Number.isInteger(quantity) || quantity < 1) {
        error.textContent = 'Enter a whole quantity of at least 1.';
        error.hidden = false;
        return;
      }
      submit.classList.add('is-loading');
      submit.disabled = true;
      try {
        const updated = await api.addStock(product.id, { quantity, note: note.value.trim() });
        modal.close();
        notifySuccess(`Added ${quantity} to ${product.name} — now ${updated.stock} in stock.`, 'Stock updated');
        emitDataChanged({ type: 'stock' });
        await load();
      } catch (err) {
        error.textContent = errorText(err);
        error.hidden = false;
        submit.classList.remove('is-loading');
        submit.disabled = false;
      }
    });
  }

  async function restockAllLow(event) {
    const button = event.currentTarget;
    button.classList.add('is-loading');
    button.disabled = true;
    try {
      const data = await api.lowStock();
      const lines = data.lowStock.map((product) => ({
        productId: product.id,
        quantity: Math.max(product.minStock - product.stock, 1),
        note: 'Restock to minimum',
      }));
      if (!lines.length) {
        notifySuccess('Nothing is below its minimum right now.', 'All stocked');
        return;
      }
      const result = await api.bulkRestock(lines);
      if (result.failed) notifyError(`${result.applied} restocked, ${result.failed} failed.`, 'Partly done');
      else notifySuccess(`Restocked ${result.applied} product${result.applied === 1 ? '' : 's'} to their minimum.`, 'Stock updated');
      emitDataChanged({ type: 'stock' });
      await load();
    } catch (error) {
      notifyError(errorText(error), 'Could not restock');
    } finally {
      button.classList.remove('is-loading');
      button.disabled = false;
    }
  }

  async function reload(event) {
    const button = event?.currentTarget;
    button?.classList.add('is-loading');
    try {
      await load();
    } finally {
      button?.classList.remove('is-loading');
    }
  }

  await load();
  const off = onDataChanged(() => load());
  return () => off();
}
