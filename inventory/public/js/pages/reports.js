/** Reports — revenue trend, best sellers, stock valuation and CSV exports. */

import {
  h,
  svgIcon,
  money,
  compactMoney,
  num,
  dateLabel,
  shortDate,
  todayISO,
  addDaysISO,
} from '../core/dom.js';
import { api, downloadFromApi } from '../core/api.js';
import { state } from '../core/store.js';
import { setPageChrome } from '../core/layout.js';
import { emptyState, errorText, notifyError, notifySuccess, pageHeader, statTile } from '../core/ui.js';

const PRESETS = [
  { id: 'today', label: 'Today', days: 0 },
  { id: '7', label: '7 days', days: 6 },
  { id: '30', label: '30 days', days: 29 },
  { id: '90', label: '90 days', days: 89 },
];

export async function reportsView({ outlet, query }) {
  setPageChrome({ title: 'Reports', subtitle: 'Performance, valuation and exports' });

  const viewState = {
    from: query.get('from') || addDaysISO(todayISO(), -29),
    to: query.get('to') || todayISO(),
    preset: query.get('preset') || '30',
  };

  const summaryHost = h('div', { class: 'stat-grid' });
  const chartHost = h('div');
  const tablesHost = h('div', { class: 'two-col' });
  const exportHost = h('div');

  const fromInput = h('input', { class: 'input', type: 'date', value: viewState.from, 'aria-label': 'From date', style: { 'max-width': '160px' } });
  const toInput = h('input', { class: 'input', type: 'date', value: viewState.to, 'aria-label': 'To date', style: { 'max-width': '160px' } });

  const presetBar = h(
    'div',
    { class: 'range-bar' },
    h(
      'div',
      { class: 'segmented' },
      PRESETS.map((preset) =>
        h(
          'button',
          {
            type: 'button',
            class: preset.id === viewState.preset ? 'is-active' : '',
            on: { click: (event) => applyPreset(preset, event.currentTarget) },
          },
          preset.label,
        ),
      ),
    ),
    h('span', { class: 'small muted', text: 'or' }),
    fromInput,
    h('span', { class: 'small muted', text: '→' }),
    toInput,
    h(
      'button',
      {
        class: 'btn btn--sm',
        type: 'button',
        on: {
          click: () => {
            viewState.from = fromInput.value;
            viewState.to = toInput.value;
            viewState.preset = 'custom';
            for (const b of presetBar.querySelectorAll('.segmented button')) b.classList.remove('is-active');
            load();
          },
        },
      },
      'Apply',
    ),
  );

  const page = h(
    'div',
    { class: 'page' },
    pageHeader({
      title: 'Reports',
      subtitle: 'Revenue, profit, best sellers, slow movers and stock valuation.',
      actions: [
        h('a', { class: 'btn', href: '#/sales' }, svgIcon('ledger', 16), 'Open register'),
      ],
    }),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: 'Reporting period' }), h('span', { class: 'spacer' }), presetBar)),
    summaryHost,
    chartHost,
    tablesHost,
    exportHost,
  );

  outlet.replaceChildren(page);

  function applyPreset(preset, button) {
    viewState.preset = preset.id;
    viewState.to = todayISO();
    viewState.from = addDaysISO(todayISO(), -preset.days);
    fromInput.value = viewState.from;
    toInput.value = viewState.to;
    for (const b of presetBar.querySelectorAll('.segmented button')) b.classList.toggle('is-active', b === button);
    load();
  }

  async function load() {
    chartHost.replaceChildren(h('div', { class: 'card' }, h('div', { class: 'card-body' }, h('div', { class: 'skeleton', style: { height: '180px' } }))));
    try {
      const report = await api.report({ from: viewState.from, to: viewState.to });
      paint(report);
    } catch (error) {
      chartHost.replaceChildren(
        emptyState({ icon: 'wifiOff', title: 'Could not load the report', message: errorText(error), action: h('button', { class: 'btn', on: { click: () => load() } }, 'Retry') }),
      );
    }
  }

  function paint(report) {
    const { totals, range } = report;
    summaryHost.replaceChildren(
      statTile({ label: 'Revenue', value: money(totals.revenue, state.currency), icon: 'cart', tone: 'accent', foot: h('span', null, `${num(totals.transactions)} sales · ${num(totals.quantity)} pcs`) }),
      statTile({ label: 'Gross profit', value: money(totals.profit, state.currency), icon: 'chart', tone: totals.profit >= 0 ? 'good' : 'warn', foot: h('span', null, `${totals.marginPercent}% margin`) }),
      statTile({ label: 'Average bill', value: money(totals.avgSale, state.currency), icon: 'ledger', foot: h('span', null, dateLabel(range.from) === dateLabel(range.to) ? dateLabel(range.from) : `${dateLabel(range.from)} → ${dateLabel(range.to)}`) }),
      statTile({ label: 'Stock value', value: money(report.valuation.costValue, state.currency), icon: 'package', foot: h('span', null, `${num(report.valuation.units)} units · ${money(report.valuation.retailValue, state.currency)} retail`) }),
    );

    /* chart */
    const series = report.series;
    const max = Math.max(...series.map((d) => d.revenue), 1);
    const showEvery = Math.ceil(series.length / 10);
    chartHost.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h(
          'div',
          { class: 'card-head' },
          h('h3', { text: 'Daily revenue' }),
          h('span', { class: 'badge badge--blue badge--dotless' }, `${compactMoney(totals.revenue, state.currency)} · ${series.length} day${series.length === 1 ? '' : 's'}`),
        ),
        h(
          'div',
          { class: 'card-body' },
          h(
            'div',
            { class: 'chart' },
            series.map((day) =>
              h(
                'div',
                {
                  class: 'chart-col',
                  title: `${dateLabel(day.date)} · ${money(day.revenue, state.currency)} · ${day.quantity} pcs · ${day.transactions} sales`,
                },
                h('i', { class: day.revenue ? '' : 'is-zero', style: { height: `${Math.max((day.revenue / max) * 100, day.revenue ? 3 : 1)}%` } }),
              ),
            ),
          ),
          h(
            'div',
            { class: 'chart-axis' },
            series
              .filter((_, index) => index % showEvery === 0)
              .map((day) => h('span', { text: shortDate(day.date) })),
          ),
        ),
      ),
    );

    /* top products + slow movers */
    const top = report.topProducts;
    const maxTop = Math.max(...top.map((p) => p.revenue), 1);
    tablesHost.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', { text: 'Best sellers' })),
        top.length
          ? h(
              'div',
              { class: 'card-body' },
              h(
                'div',
                { class: 'bar-list' },
                top.map((product, index) =>
                  h(
                    'div',
                    { class: 'bar-row' },
                    h(
                      'div',
                      { class: 'bar-row-top' },
                      h('span', { class: 'truncate' }, h('strong', { text: `${index + 1}. ${product.name}` }), h('span', { class: 'muted', text: ` · ${product.quantity} pcs` })),
                      h('span', { class: 'nowrap', text: money(product.revenue, state.currency) }),
                    ),
                    h('div', { class: 'bar-track' }, h('i', { style: { width: `${Math.max((product.revenue / maxTop) * 100, 3)}%` } })),
                  ),
                ),
              ),
            )
          : emptyState({ icon: 'chart', title: 'No sales in this period', message: 'Choose a wider date range or record a sale.' }),
      ),
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', { text: 'Slow movers & dead stock' }), h('a', { class: 'link-btn small', href: '#/stock' }, 'Manage stock')),
        report.slowMovers.length
          ? h(
              'div',
              { class: 'table-wrap' },
              h(
                'table',
                { class: 'data' },
                h('thead', null, h('tr', null, h('th', { text: 'Product' }), h('th', { class: 'num', text: 'Stock' }), h('th', { class: 'num', text: 'Sold' }), h('th', { class: 'num', text: 'Value' }))),
                h(
                  'tbody',
                  null,
                  report.slowMovers.map((product) =>
                    h(
                      'tr',
                      null,
                      h('td', null, h('a', { href: `#/product/${product.id}`, text: product.name }), product.isLow ? h('span', { class: 'badge badge--low', style: { 'margin-left': '6px' } }, 'Low') : null),
                      h('td', { class: 'num', text: num(product.stock) }),
                      h('td', { class: 'num', text: num(product.sold) }),
                      h('td', { class: 'num', text: money(product.value, state.currency) }),
                    ),
                  ),
                ),
              ),
            )
          : emptyState({ icon: 'box', title: 'No products yet', message: 'Add products to see slow movers.' }),
      ),
    );

    /* exports */
    exportHost.replaceChildren(
      h(
        'div',
        { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', { text: 'Exports & backups' }), h('span', { class: 'small muted', text: 'CSV opens in Excel, Google Sheets and Numbers' })),
        h(
          'div',
          { class: 'card-body', style: { display: 'grid', gap: '8px', 'grid-template-columns': 'repeat(auto-fit, minmax(230px, 1fr))' } },
          exportButton({
            label: 'Sales for this period',
            hint: `${dateLabel(range.from)} → ${dateLabel(range.to)} · includes profit columns`,
            icon: 'download',
            run: () => downloadFromApi(`/reports/sales.csv?${new URLSearchParams({ from: viewState.from, to: viewState.to })}`, 'sales.csv'),
          }),
          exportButton({
            label: 'All products',
            hint: 'Catalogue with prices, stock and values',
            icon: 'box',
            run: () => downloadFromApi('/reports/products.csv', 'products.csv'),
          }),
          exportButton({
            label: 'Stock history',
            hint: 'Every movement in this period',
            icon: 'history',
            run: () => downloadFromApi(`/reports/stock-history.csv?${new URLSearchParams({ from: viewState.from, to: viewState.to })}`, 'stock-history.csv'),
          }),
          exportButton({
            label: 'Alert log',
            hint: 'SMS / WhatsApp delivery attempts',
            icon: 'bell',
            run: () => downloadFromApi('/reports/alerts.csv', 'alerts.csv'),
          }),
        ),
        h(
          'div',
          { class: 'card-foot' },
          h(
            'div',
            { class: 'notice notice--info', style: { flex: '1' } },
            svgIcon('info', 16),
            h('div', null, 'Full database backups (SQLite snapshots) are created nightly and can be downloaded from ', h('a', { href: '#/settings' }, 'Settings → Backups'), '.'),
          ),
        ),
      ),
    );
  }

  fromInput.addEventListener('change', () => {
    viewState.from = fromInput.value;
  });
  toInput.addEventListener('change', () => {
    viewState.to = toInput.value;
  });

  await load();
  return null;
}

function exportButton({ label, hint, icon, run }) {
  return h(
    'button',
    {
      class: 'list-item',
      type: 'button',
      style: { border: '1px solid var(--line)', 'border-radius': '10px', padding: '11px 12px', background: '#fff', cursor: 'pointer', 'text-align': 'left', width: '100%' },
      on: {
        click: async (event) => {
          const button = event.currentTarget;
          button.disabled = true;
          try {
            const result = await run();
            notifySuccess(`${result.filename} downloaded (${Math.round(result.size / 1024)} KB).`, 'Export ready');
          } catch (error) {
            notifyError(errorText(error), 'Export failed');
          } finally {
            button.disabled = false;
          }
        },
      },
    },
    h('span', { class: 'stat-icon' }, svgIcon(icon, 16)),
    h(
      'span',
      { class: 'list-item-main' },
      h('span', { class: 'list-item-title', text: label }),
      h('span', { class: 'list-item-sub', text: hint }),
    ),
    svgIcon('download', 15),
  );
}
