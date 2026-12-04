/** Stock History — every movement with date filtering and CSV export. */

import {
  h,
  svgIcon,
  num,
  money,
  dateLabel,
  timeLabel,
  todayISO,
  addDaysISO,
  debounce,
} from '../core/dom.js';
import { api, downloadFromApi } from '../core/api.js';
import { state } from '../core/store.js';
import { setPageChrome } from '../core/layout.js';
import { emptyState, errorText, notifyError, notifySuccess, pageHeader, statTile } from '../core/ui.js';

const TYPES = [
  { id: '', label: 'All activity' },
  { id: 'sale', label: 'Sales' },
  { id: 'stock_in', label: 'Stock added' },
  { id: 'adjustment', label: 'Corrections' },
  { id: 'sale_cancelled', label: 'Cancelled sales' },
  { id: 'opening', label: 'Opening stock' },
];

export async function stockHistoryView({ outlet, query }) {
  setPageChrome({ title: 'Stock History', subtitle: 'Every stock movement' });

  const productId = query.get('productId') || '';
  const viewState = {
    from: query.get('from') || addDaysISO(todayISO(), -29),
    to: query.get('to') || todayISO(),
    type: query.get('type') || '',
    q: query.get('q') || '',
    offset: 0,
    limit: 100,
  };

  const summaryHost = h('div', { class: 'stat-grid' });
  const tableHost = h('div', { 'aria-live': 'polite' });
  const pagerHost = h('div');

  const fromInput = h('input', { class: 'input', type: 'date', value: viewState.from, 'aria-label': 'From date', style: { 'max-width': '160px' } });
  const toInput = h('input', { class: 'input', type: 'date', value: viewState.to, 'aria-label': 'To date', style: { 'max-width': '160px' } });
  const typeSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Activity type', style: { 'max-width': '170px' } },
    TYPES.map((t) => h('option', { value: t.id, text: t.label, selected: t.id === viewState.type })),
  );
  const searchInput = h('input', {
    class: 'input',
    type: 'search',
    value: viewState.q,
    placeholder: 'Search product…',
    'aria-label': 'Search stock history by product',
    'data-global-search': '',
  });

  const filterBar = h(
    'div',
    { class: 'toolbar' },
    h('span', { class: 'small muted', text: 'From' }),
    fromInput,
    h('span', { class: 'small muted', text: 'to' }),
    toInput,
    typeSelect,
    h('div', { class: 'search' }, svgIcon('search', 17), searchInput),
    h(
      'button',
      {
        class: 'btn btn--sm',
        type: 'button',
        on: { click: () => applyQuickRange(6) },
      },
      'Last 7 days',
    ),
    h('button', { class: 'btn btn--sm', type: 'button', on: { click: () => applyQuickRange(29) } }, 'Last 30 days'),
    h(
      'button',
      {
        class: 'btn btn--sm',
        type: 'button',
        on: {
          click: async () => {
            try {
              await downloadFromApi(
                `/reports/stock-history.csv?${new URLSearchParams({ from: viewState.from, to: viewState.to })}`,
                'stock-history.csv',
              );
              notifySuccess('Stock history CSV exported.', 'Export ready');
            } catch (error) {
              notifyError(errorText(error), 'Export failed');
            }
          },
        },
      },
      svgIcon('download', 15),
      'Export CSV',
    ),
  );

  const page = h(
    'div',
    { class: 'page' },
    pageHeader({
      title: 'Stock History',
      subtitle: productId ? 'Filtered to one product' : 'Sales, restocks and corrections with previous and updated quantities.',
      actions: [
        productId
          ? h('a', { class: 'btn', href: `#/product/${productId}` }, svgIcon('arrowLeft', 16), 'Back to product')
          : null,
        h('a', { class: 'btn', href: '#/stock' }, svgIcon('truck', 16), 'Stock management'),
      ],
    }),
    summaryHost,
    h('div', { class: 'card' }, filterBar, tableHost, pagerHost),
  );
  outlet.replaceChildren(page);

  function applyQuickRange(days) {
    viewState.from = addDaysISO(todayISO(), -days);
    viewState.to = todayISO();
    viewState.offset = 0;
    fromInput.value = viewState.from;
    toInput.value = viewState.to;
    load();
  }

  async function load({ quiet = false } = {}) {
    if (!quiet) {
      tableHost.replaceChildren(
        h(
          'div',
          { class: 'card-body' },
          Array.from({ length: 6 }, () => h('div', { class: 'skeleton skeleton-line', style: { height: '34px' } })),
        ),
      );
    }
    const params = {
      from: viewState.from,
      to: viewState.to,
      type: viewState.type || undefined,
      q: viewState.q || undefined,
      productId: productId || undefined,
      limit: viewState.limit,
      offset: viewState.offset,
    };
    try {
      const [list, summary] = await Promise.all([api.stockHistory(params), api.stockHistorySummary(params)]);
      paint(list, summary);
    } catch (error) {
      tableHost.replaceChildren(
        emptyState({
          icon: 'wifiOff',
          title: 'Could not load stock history',
          message: errorText(error),
          action: h('button', { class: 'btn', on: { click: () => load() } }, 'Retry'),
        }),
      );
    }
  }

  function paint(list, summary) {
    summaryHost.replaceChildren(
      statTile({ label: 'Movements', value: num(summary.events), icon: 'history', foot: h('span', null, `${dateLabel(viewState.from)} → ${dateLabel(viewState.to)}`) }),
      statTile({ label: 'Units added', value: num(summary.added), icon: 'arrowDown', tone: 'good', foot: h('span', null, 'Restocks, returns, openings') }),
      statTile({ label: 'Units sold', value: num(summary.sold), icon: 'cart', foot: h('span', null, 'Across completed sales') }),
      statTile({
        label: 'Net change',
        value: `${summary.net >= 0 ? '+' : '−'}${num(Math.abs(summary.net))}`,
        icon: 'chart',
        tone: summary.net >= 0 ? 'good' : 'warn',
        foot: h('span', null, 'Added minus sold'),
      }),
    );

    if (!list.items.length) {
      tableHost.replaceChildren(
        emptyState({
          icon: 'history',
          title: 'No stock activity in this range',
          message: 'Try a wider date range. Opening stock, sales, restocks and corrections all appear here permanently.',
        }),
      );
      pagerHost.replaceChildren();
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
              h('th', { text: 'Date & time' }),
              h('th', { text: 'Product' }),
              h('th', { text: 'Activity' }),
              h('th', { class: 'num', text: 'Previous' }),
              h('th', { class: 'num', text: 'Added' }),
              h('th', { class: 'num', text: 'Sold' }),
              h('th', { class: 'num', text: 'Updated' }),
              h('th', { text: 'Note' }),
            ),
          ),
          h(
            'tbody',
            null,
            list.items.map((movement) =>
              h(
                'tr',
                null,
                h(
                  'td',
                  { class: 'nowrap' },
                  h('div', { class: 'small', text: dateLabel(movement.movedAt) }),
                  h('div', { class: 'mono muted small', text: timeLabel(movement.movedAt) }),
                ),
                h(
                  'td',
                  null,
                  movement.productId
                    ? h('a', { href: `#/product/${movement.productId}`, text: movement.productName })
                    : h('span', { text: movement.productName }),
                ),
                h('td', null, h('span', { class: `badge badge--${movement.added ? 'ok' : movement.sold ? 'blue' : 'neutral'} badge--dotless` }, movement.typeLabel)),
                h('td', { class: 'num', text: num(movement.prevStock) }),
                h('td', { class: 'num', style: { color: movement.added ? 'var(--green-700)' : 'var(--muted-2)', 'font-weight': movement.added ? '600' : '400' }, text: movement.added ? `+${num(movement.added)}` : '—' }),
                h('td', { class: 'num', style: { color: movement.sold ? 'var(--blue-700)' : 'var(--muted-2)', 'font-weight': movement.sold ? '600' : '400' }, text: movement.sold ? `−${num(movement.sold)}` : '—' }),
                h('td', { class: 'num' }, h('strong', { text: num(movement.newStock) })),
                h('td', { class: 'small muted', style: { 'max-width': '230px' }, text: movement.note || '—' }),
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
        h('span', { text: `${num(list.total)} movement${list.total === 1 ? '' : 's'} · page ${pageIndex} of ${pages}` }),
        h(
          'div',
          { class: 'row', style: { gap: '6px' } },
          h(
            'button',
            { class: 'btn btn--sm', type: 'button', disabled: viewState.offset === 0, on: { click: () => ((viewState.offset = Math.max(0, viewState.offset - viewState.limit)), load()) } },
            'Previous',
          ),
          h(
            'button',
            {
              class: 'btn btn--sm',
              type: 'button',
              disabled: viewState.offset + viewState.limit >= list.total,
              on: { click: () => ((viewState.offset += viewState.limit), load()) },
            },
            'Next',
          ),
        ),
      ),
    );
  }

  fromInput.addEventListener('change', () => {
    viewState.from = fromInput.value;
    viewState.offset = 0;
    load();
  });
  toInput.addEventListener('change', () => {
    viewState.to = toInput.value;
    viewState.offset = 0;
    load();
  });
  typeSelect.addEventListener('change', () => {
    viewState.type = typeSelect.value;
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

  await load();
  return null;
}
