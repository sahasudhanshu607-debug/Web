/** Daily Sales Register — date-wise register, totals, edit/cancel, CSV export. */

import {
  h,
  svgIcon,
  money,
  num,
  dateLabel,
  timeLabel,
  todayISO,
  addDaysISO,
  debounce,
} from '../core/dom.js';
import { api, downloadFromApi } from '../core/api.js';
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

export async function salesView({ outlet, query }) {
  setPageChrome({ title: 'Daily Sales Register', subtitle: 'Every sale, saved permanently' });

  const today = todayISO();
  const viewState = {
    date: query.get('date') || today,
    q: query.get('q') || '',
    status: query.get('status') || 'active',
    limit: 200,
    offset: 0,
    exporting: false,
  };

  const statsHost = h('div', { class: 'stat-grid' });
  const listHost = h('div', { 'aria-live': 'polite' });
  const pagerHost = h('div');
  const dateLabelEl = h('span', { class: 'badge badge--blue badge--dotless' });
  const headline = h('div', { class: 'section-title' });

  const dateInput = h('input', {
    class: 'input',
    type: 'date',
    value: viewState.date,
    max: today,
    'aria-label': 'Register date',
    style: { 'max-width': '170px' },
  });
  const searchInput = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Search by product or producer…',
    value: viewState.q,
    'aria-label': 'Search sales by product name',
    'data-global-search': '',
  });
  const statusSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Sale status', style: { 'max-width': '160px' } },
    [
      { id: 'active', label: 'Completed' },
      { id: 'cancelled', label: 'Cancelled' },
      { id: 'all', label: 'All sales' },
    ].map((option) => h('option', { value: option.id, text: option.label, selected: option.id === viewState.status })),
  );

  const page = h(
    'div',
    { class: 'page' },
    pageHeader({
      title: 'Daily Sales Register',
      subtitle: 'Sales are grouped by the day they happened and stored permanently.',
      actions: [
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            on: { click: () => exportCsv('day') },
          },
          svgIcon('download', 16),
          'Export day (CSV)',
        ),
        h(
          'a',
          { class: 'btn btn--primary', href: '#/products' },
          svgIcon('cart', 16),
          'Record a sale',
        ),
      ],
    }),
    statsHost,
    h(
      'div',
      { class: 'card' },
      h(
        'div',
        { class: 'toolbar' },
        h(
          'div',
          { class: 'row', style: { gap: '6px' } },
          h(
            'button',
            { class: 'icon-btn', type: 'button', title: 'Previous day', 'aria-label': 'Previous day', on: { click: () => shiftDate(-1) } },
            svgIcon('chevronLeft', 18),
          ),
          dateInput,
          h(
            'button',
            { class: 'icon-btn', type: 'button', title: 'Next day', 'aria-label': 'Next day', on: { click: () => shiftDate(1) } },
            svgIcon('chevronRight', 18),
          ),
          h('button', { class: 'btn btn--sm', type: 'button', on: { click: () => setDate(today) } }, 'Today'),
        ),
        h('div', { class: 'search' }, svgIcon('search', 17), searchInput),
        statusSelect,
      ),
      h('div', { style: { padding: '12px 14px 0' } }, headline),
      listHost,
      pagerHost,
    ),
  );

  outlet.replaceChildren(page);

  function shiftDate(days) {
    const next = addDaysISO(viewState.date, days);
    if (next > today) return;
    setDate(next);
  }

  function setDate(value) {
    if (!value) return;
    viewState.date = value;
    viewState.offset = 0;
    dateInput.value = value;
    load();
  }

  async function exportCsv(scope) {
    try {
      const params =
        scope === 'day'
          ? { date: viewState.date }
          : { from: addDaysISO(today, -29), to: today };
      await downloadFromApi(`/sales/export.csv?${new URLSearchParams(params)}`, `sales-${viewState.date}.csv`);
      notifySuccess(`Sales CSV exported (${scope === 'day' ? dateLabel(viewState.date) : 'last 30 days'}).`, 'Export ready');
    } catch (error) {
      notifyError(errorText(error), 'Export failed');
    }
  }

  async function load({ quiet = false } = {}) {
    if (!quiet) {
      listHost.replaceChildren(
        h(
          'div',
          { class: 'card-body' },
          Array.from({ length: 5 }, () => h('div', { class: 'skeleton skeleton-line', style: { height: '40px' } })),
        ),
      );
    }
    try {
      const [list, summary] = await Promise.all([
        api.sales({
          date: viewState.date,
          q: viewState.q,
          status: viewState.status,
          limit: viewState.limit,
          offset: viewState.offset,
        }),
        api.salesSummary({ date: viewState.date, q: viewState.q, status: viewState.status }),
      ]);
      paint(list, summary);
    } catch (error) {
      listHost.replaceChildren(
        emptyState({
          icon: 'wifiOff',
          title: 'Could not load the register',
          message: errorText(error),
          action: h('button', { class: 'btn', on: { click: () => load() } }, svgIcon('refresh', 16), 'Retry'),
        }),
      );
    }
  }

  function paint(list, summary) {
    const isToday = viewState.date === today;
    dateLabelEl.textContent = isToday ? 'Today' : dateLabel(viewState.date);
    headline.replaceChildren(
      h('h3', { text: isToday ? "Today's sales" : `Sales on ${dateLabel(viewState.date)}` }),
      h(
        'div',
        { class: 'row' },
        dateLabelEl,
        h('span', { class: 'small muted', text: `${num(list.total)} sale${list.total === 1 ? '' : 's'}` }),
      ),
    );

    statsHost.replaceChildren(
      statTile({
        label: isToday ? "Today's revenue" : 'Day revenue',
        value: money(summary.revenue, state.currency),
        icon: 'cart',
        tone: 'accent',
        foot: h('span', null, h('strong', { text: `${num(summary.quantity)} pcs` }), ` · ${num(summary.transactions)} bill${summary.transactions === 1 ? '' : 's'}`),
      }),
      statTile({
        label: 'Average bill',
        value: money(summary.avgSale, state.currency),
        icon: 'ledger',
        foot: h('span', null, 'Across the selected day'),
      }),
      statTile({
        label: 'Profit this day',
        value: money(summary.profit, state.currency),
        icon: 'chart',
        tone: summary.profit >= 0 ? 'good' : 'warn',
        foot: h('span', null, 'Selling − cost price'),
      }),
      statTile({
        label: 'Today (all time)',
        value: money(summary.today.revenue, state.currency),
        icon: 'calendar',
        foot: h('span', null, `${num(summary.today.transactions)} sales today`),
      }),
    );

    if (!list.items.length) {
      listHost.replaceChildren(
        emptyState({
          icon: 'ledger',
          title: viewState.q ? 'No sales match this search' : `No sales on ${dateLabel(viewState.date)}`,
          message: viewState.q
            ? 'Try a different product name, or clear the search.'
            : 'Sales recorded from any product page appear here with their exact time, product photo and amount.',
          action: h('a', { class: 'btn btn--primary', href: '#/products' }, svgIcon('cart', 16), 'Sell a product'),
        }),
      );
      pagerHost.replaceChildren();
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
            h(
              'tr',
              null,
              h('th', { text: '# / time' }),
              h('th', { text: 'Product' }),
              h('th', { text: 'Producer' }),
              h('th', { class: 'num', text: 'Qty' }),
              h('th', { class: 'num', text: 'Price / unit' }),
              h('th', { class: 'num', text: 'Total' }),
              h('th', { text: 'Status' }),
              h('th', { class: 'actions-cell', text: 'Actions' }),
            ),
          ),
          h(
            'tbody',
            null,
            list.items.map((sale) =>
              h(
                'tr',
                { class: sale.cancelled ? 'row-cancelled' : '' },
                h(
                  'td',
                  { class: 'nowrap' },
                  h('div', { class: 'mono muted small', text: `#${String(sale.id).padStart(4, '0')}` }),
                  h('div', { class: 'small', text: timeLabel(sale.soldAt) }),
                ),
                h(
                  'td',
                  null,
                  h(
                    'div',
                    { class: 'cell-product' },
                    productThumb({ photo: sale.photo }, 38),
                    h(
                      'span',
                      null,
                      h('span', { class: 'cell-product-name sale-name', text: sale.productName }),
                      h('span', { class: 'cell-product-sub', text: sale.note || dateLabel(sale.saleDate) }),
                    ),
                  ),
                ),
                h('td', { class: 'small', text: sale.producer || '—' }),
                h('td', { class: 'num', text: num(sale.quantity) }),
                h('td', { class: 'num', text: money(sale.unitPrice, state.currency) }),
                h('td', { class: 'num' }, h('strong', { text: money(sale.total, state.currency) })),
                h(
                  'td',
                  null,
                  sale.cancelled
                    ? h('span', { class: 'badge badge--neutral' }, 'Cancelled')
                    : h('span', { class: 'badge badge--ok' }, 'Completed'),
                ),
                h(
                  'td',
                  { class: 'actions-cell' },
                  sale.cancelled
                    ? h(
                        'button',
                        {
                          class: 'btn btn--sm',
                          type: 'button',
                          on: { click: () => restoreSale(sale) },
                        },
                        svgIcon('undo', 14),
                        'Restore',
                      )
                    : h(
                        'button',
                        {
                          class: 'btn btn--sm',
                          type: 'button',
                          'aria-label': `Edit sale ${sale.id}`,
                          on: { click: () => editSale(sale) },
                        },
                        svgIcon('edit', 14),
                      ),
                  !sale.cancelled
                    ? h(
                        'button',
                        {
                          class: 'btn btn--sm btn--danger-ghost',
                          type: 'button',
                          'aria-label': `Cancel sale ${sale.id}`,
                          on: { click: () => cancelSale(sale) },
                        },
                        svgIcon('trash', 14),
                      )
                    : null,
                ),
              ),
            ),
          ),
        ),
      ),
    );

    const pageIndex = Math.floor(viewState.offset / viewState.limit) + 1;
    const pages = Math.max(1, Math.ceil(list.total / viewState.limit));
    pagerHost.replaceChildren(
      h(
        'div',
        { class: 'pagination' },
        h('span', { text: `Showing ${viewState.offset + 1}–${Math.min(viewState.offset + list.items.length, list.total)} of ${num(list.total)}` }),
        h(
          'div',
          { class: 'row', style: { gap: '6px' } },
          h(
            'button',
            {
              class: 'btn btn--sm',
              type: 'button',
              disabled: viewState.offset === 0,
              on: { click: () => ((viewState.offset = Math.max(0, viewState.offset - viewState.limit)), load()) },
            },
            svgIcon('chevronLeft', 15),
            'Prev',
          ),
          h('span', { class: 'small muted', text: `Page ${pageIndex} of ${pages}` }),
          h(
            'button',
            {
              class: 'btn btn--sm',
              type: 'button',
              disabled: viewState.offset + viewState.limit >= list.total,
              on: { click: () => ((viewState.offset += viewState.limit), load()) },
            },
            'Next',
            svgIcon('chevronRight', 15),
          ),
          h('span', { class: 'spacer' }),
          h(
            'button',
            { class: 'btn btn--sm', type: 'button', on: { click: () => exportCsv('day') } },
            svgIcon('download', 15),
            'Export day',
          ),
        ),
      ),
    );
  }

  function editSale(sale) {
    const qtyInput = h('input', { class: 'input', type: 'text', inputmode: 'numeric', value: String(sale.quantity), 'aria-label': 'Quantity' });
    const priceInput = h('input', { class: 'input', type: 'text', inputmode: 'decimal', value: Number(sale.unitPrice).toFixed(2), 'aria-label': 'Unit price' });
    const noteInput = h('input', { class: 'input', value: sale.note || '', placeholder: 'Optional note', 'aria-label': 'Note' });
    const totalOut = h('strong', { text: money(sale.total, state.currency) });
    const errorBox = h('div', { class: 'form-error', hidden: true });

    const recalc = () => {
      const qty = Math.max(0, Number(qtyInput.value.replace(/[^\d]/g, '')) || 0);
      const price = Math.max(0, Number(priceInput.value.replace(/[^\d.]/g, '')) || 0);
      totalOut.textContent = money(qty * price, state.currency);
      return { qty, price };
    };
    qtyInput.addEventListener('input', recalc);
    priceInput.addEventListener('input', recalc);

    const modal = openModal({
      title: `Edit sale #${sale.id}`,
      subtitle: `${sale.productName} · original ${sale.quantity} × ${money(sale.unitPrice, state.currency)}`,
      body: h(
        'div',
        { class: 'stack' },
        h(
          'div',
          { class: 'row', style: { 'flex-wrap': 'nowrap', 'align-items': 'center', gap: '12px' } },
          productThumb({ photo: sale.photo }, 48),
          h(
            'div',
            null,
            h('div', { style: { 'font-weight': '600' }, text: sale.productName }),
            h('div', { class: 'small muted', text: `${sale.producer || 'No producer'} · ${dateLabel(sale.saleDate)} ${timeLabel(sale.soldAt)}` }),
          ),
        ),
        errorBox,
        h(
          'div',
          { class: 'form-grid form-grid--2' },
          h('div', { class: 'field' }, h('label', { text: 'Quantity sold' }), qtyInput),
          h('div', { class: 'field' }, h('label', { text: 'Selling price / unit' }), priceInput),
        ),
        h('div', { class: 'field' }, h('label', { text: 'Note' }), noteInput),
        h('div', { class: 'total-row' }, h('span', { class: 'label', text: 'Updated total' }), totalOut),
        h('p', { class: 'small muted', text: 'Stock is adjusted automatically: increasing the quantity deducts more stock, reducing it returns stock.' }),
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
                const { qty, price } = recalc();
                if (qty <= 0) {
                  errorBox.replaceChildren(svgIcon('alert', 16), h('span', { text: 'Quantity must be at least 1.' }));
                  errorBox.hidden = false;
                  return;
                }
                button.classList.add('is-loading');
                button.disabled = true;
                try {
                  await api.updateSale(sale.id, { quantity: qty, unitPrice: price, note: noteInput.value });
                  modal.close();
                  notifySuccess('Sale updated and stock adjusted.', 'Saved');
                  emitDataChanged({ type: 'sale-updated', id: sale.id });
                  load({ quiet: true });
                } catch (error) {
                  errorBox.replaceChildren(svgIcon('alert', 16), h('span', { text: errorText(error) }));
                  errorBox.hidden = false;
                  button.classList.remove('is-loading');
                  button.disabled = false;
                }
              },
            },
          },
          'Save changes',
        ),
      ],
    });
  }

  async function cancelSale(sale) {
    const ok = await confirmDialog({
      title: `Cancel sale #${sale.id}?`,
      message:
        'The sale stays in the register marked as cancelled, and the sold quantity is returned to stock automatically.',
      confirmLabel: 'Cancel sale & return stock',
      cancelLabel: 'Keep sale',
      details: h(
        'div',
        { class: 'receipt' },
        h('div', { class: 'receipt-row' }, h('span', { class: 'muted', text: 'Product' }), h('span', { text: sale.productName })),
        h('div', { class: 'receipt-row' }, h('span', { class: 'muted', text: 'Quantity' }), h('span', { text: `${sale.quantity} pcs` })),
        h('div', { class: 'receipt-row' }, h('span', { class: 'muted', text: 'Amount' }), h('span', { text: money(sale.total, state.currency) })),
      ),
    });
    if (!ok) return;
    try {
      await api.cancelSale(sale.id, '');
      notifySuccess(`${sale.quantity} pcs returned to stock.`, 'Sale cancelled');
      emitDataChanged({ type: 'sale-cancelled', id: sale.id });
      load({ quiet: true });
    } catch (error) {
      notifyError(errorText(error), 'Could not cancel sale');
    }
  }

  async function restoreSale(sale) {
    const ok = await confirmDialog({
      title: `Restore sale #${sale.id}?`,
      message: 'The sale becomes active again and its quantity is deducted from stock (only if enough stock is available).',
      confirmLabel: 'Restore sale',
      tone: 'primary',
    });
    if (!ok) return;
    try {
      await api.restoreSale(sale.id);
      notifySuccess('Sale restored.', 'Done');
      emitDataChanged({ type: 'sale-restored', id: sale.id });
      load({ quiet: true });
    } catch (error) {
      notifyError(errorText(error), 'Could not restore sale');
    }
  }

  dateInput.addEventListener('change', () => setDate(dateInput.value));
  statusSelect.addEventListener('change', () => {
    viewState.status = statusSelect.value;
    viewState.offset = 0;
    load();
  });
  searchInput.addEventListener(
    'input',
    debounce(() => {
      viewState.q = searchInput.value;
      viewState.offset = 0;
      load();
    }, 240),
  );

  const unsubscribe = onDataChanged((detail) => {
    if (String(detail?.type || '').startsWith('sale')) load({ quiet: true });
  });

  await load();

  const saleParam = query.get('sale');
  if (saleParam) {
    try {
      const sale = await api.sale(Number(saleParam));
      if (sale.saleDate !== viewState.date) setDate(sale.saleDate);
      else editSale(sale);
    } catch {
      /* ignore bad deep links */
    }
  }

  return () => unsubscribe();
}
