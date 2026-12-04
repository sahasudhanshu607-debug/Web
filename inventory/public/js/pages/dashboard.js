/** Dashboard — headline KPIs, today's sales, recent activity and low-stock pulse. */

import {
  h,
  svgIcon,
  money,
  compactMoney,
  num,
  timeLabel,
  dateLabel,
  relativeTime,
  shortDate,
  initials,
} from '../core/dom.js';
import { api } from '../core/api.js';
import { state, setState } from '../core/store.js';
import { setPageChrome, updateLowBadge } from '../core/layout.js';
import { emptyState, errorText, notifyError, pageHeader, productThumb, statTile } from '../core/ui.js';

export async function dashboardView({ outlet, navigate }) {
  const cur = () => state.currency;
  setPageChrome({ title: 'Dashboard', subtitle: 'Business at a glance' });

  outlet.replaceChildren(
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'stat-grid' },
        Array.from({ length: 4 }, () => h('div', { class: 'stat' }, h('div', { class: 'skeleton skeleton-line', style: { width: '70%' } }), h('div', { class: 'skeleton skeleton-line', style: { width: '45%', height: '22px' } }))),
      ),
      h('div', { class: 'card' }, h('div', { class: 'card-body' }, h('div', { class: 'skeleton skeleton-line', style: { width: '40%' } }))),
    ),
  );

  let data;
  try {
    data = await api.dashboard();
  } catch (error) {
    outlet.replaceChildren(
      h(
        'div',
        { class: 'page' },
        emptyState({
          icon: 'wifiOff',
          title: 'Could not load the dashboard',
          message: errorText(error),
          action: h('button', { class: 'btn btn--primary', type: 'button', on: { click: () => render() } }, svgIcon('refresh', 16), 'Try again'),
        }),
      ),
    );
    return;
  }

  setState({ lowStockCount: data.stats.lowStock, summary: data.stats });
  updateLowBadge(data.stats.lowStock);

  const greeting = greetingText();
  const stats = data.stats;

  const page = h('div', { class: 'page' });

  /* -------------------------------- header ------------------------------- */
  page.appendChild(
    pageHeader({
      title: `${greeting.title}`,
      subtitle: `${greeting.subtitle} · ${dateLabel(new Date())} · stock valued at ${money(stats.stockValue, cur())}`,
      actions: [
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            title: 'Refresh dashboard',
            on: {
              click: async (event) => {
                const button = event.currentTarget;
                button.classList.add('is-loading');
                await render();
                button.classList.remove('is-loading');
              },
            },
          },
          svgIcon('refresh', 16),
          'Refresh',
        ),
        h('a', { class: 'btn btn--primary', href: '#/sales' }, svgIcon('cart', 16), 'Record a sale'),
      ],
    }),
  );

  /* --------------------------------- KPIs -------------------------------- */
  page.appendChild(
    h(
      'div',
      { class: 'stat-grid' },
      statTile({
        label: 'Total products',
        value: num(stats.products),
        icon: 'box',
        foot: h('span', null, h('strong', { text: `${num(stats.stock)} units` }), ' in stock'),
      }),
      statTile({
        label: "Today's sales",
        value: money(stats.todaySales, cur()),
        icon: 'cart',
        tone: 'accent',
        foot: h(
          'span',
          null,
          h('strong', { text: `${num(stats.todaySoldQty)} pcs` }),
          ` · ${num(stats.todayTransactions)} bill${stats.todayTransactions === 1 ? '' : 's'}`,
        ),
      }),
      statTile({
        label: 'Low stock products',
        value: num(stats.lowStock),
        icon: 'alert',
        tone: stats.lowStock > 0 ? 'warn' : 'good',
        foot: h(
          'span',
          null,
          stats.outOfStock > 0 ? h('strong', { text: `${stats.outOfStock} out of stock` }) : 'All items above threshold',
        ),
      }),
      statTile({
        label: 'Stock value (cost)',
        value: money(stats.stockValue, cur()),
        icon: 'chart',
        foot: h('span', null, 'Retail value ', h('strong', { text: money(stats.retailValue, cur()) })),
      }),
    ),
  );

  /* ------------------------- trend + quick actions ------------------------ */
  page.appendChild(
    h(
      'div',
      { class: 'dash-split' },
      trendCard(data.trend, cur()),
      quickActionsCard(data, navigate),
    ),
  );

  /* ------------------------- sales + low stock -------------------------- */
  const salesCard = card(
    'Recent sales',
    h('a', { class: 'link-btn small', href: '#/sales' }, 'Open register →'),
    data.recentSales.length
      ? h(
          'div',
          { class: 'card-body card-body--flush' },
          h(
            'div',
            { class: 'list' },
            data.recentSales.slice(0, 6).map((sale) =>
              h(
                'a',
                {
                  class: 'list-item',
                  href: `#/sales?sale=${sale.id}`,
                  style: { 'text-decoration': 'none', color: 'inherit' },
                },
                productThumb({ photo: sale.photo }, 38),
                h(
                  'div',
                  { class: 'list-item-main' },
                  h('div', { class: 'list-item-title', text: sale.productName }),
                  h('div', {
                    class: 'list-item-sub',
                    text: `${sale.producer || 'No producer'} · ${sale.quantity} × ${money(sale.unitPrice, cur())} · ${timeLabel(sale.soldAt)}`,
                  }),
                ),
                h(
                  'div',
                  { class: 'list-item-side' },
                  h('div', { class: 'list-item-amount', text: money(sale.total, cur()) }),
                  h('div', { class: 'small muted', text: sale.saleDate === stats.today ? 'Today' : dateLabel(sale.saleDate) }),
                ),
              ),
            ),
          ),
        )
      : emptyState({
          icon: 'cart',
          title: 'No sales yet',
          message: 'Open a product and tap “Sell product” — every sale lands here instantly.',
          action: h('a', { class: 'btn btn--primary btn--sm', href: '#/products' }, 'Browse products'),
        }),
  );

  const lowCard = card(
    `Low stock${stats.lowStock ? ` · ${stats.lowStock}` : ''}`,
    h('a', { class: 'link-btn small', href: '#/low-stock' }, 'Alerts →'),
    data.lowStock.length
      ? h(
          'div',
          { class: 'list' },
          data.lowStock.map((product) =>
            h(
              'a',
              { class: 'list-item', href: `#/product/${product.id}`, style: { 'text-decoration': 'none', color: 'inherit' } },
              productThumb(product, 38),
              h(
                'div',
                { class: 'list-item-main' },
                h('div', { class: 'list-item-title', text: product.name }),
                h('div', { class: 'list-item-sub', text: product.producer || 'No producer' }),
              ),
              h(
                'div',
                { class: 'list-item-side' },
                h('span', { class: `badge badge--${product.stock <= 0 ? 'out' : 'low'}` }, product.stock <= 0 ? 'Out' : `${product.stock} left`),
                h('div', { class: 'small muted', text: `Min ${product.minStock}` }),
              ),
            ),
          ),
        )
      : emptyState({ icon: 'shield', title: 'Everything stocked', message: 'No product is below its minimum stock level.' }),
  );

  page.appendChild(h('div', { class: 'two-col' }, salesCard, lowCard));

  /* ---------------------- stock updates + alerts feed -------------------- */
  const stockCard = card(
    'Recent stock updates',
    h('a', { class: 'link-btn small', href: '#/stock-history' }, 'Full history →'),
    data.recentStock.length
      ? h(
          'div',
          { class: 'list' },
          data.recentStock.map((movement) =>
            h(
              'div',
              { class: 'list-item' },
              h(
                'span',
                { class: `icon-dot ${movement.delta >= 0 ? 'icon-dot--in' : 'icon-dot--out'}` },
                svgIcon(movement.delta >= 0 ? 'arrowDown' : 'arrowUp', 15),
              ),
              h(
                'div',
                { class: 'list-item-main' },
                h('div', { class: 'list-item-title', text: movement.productName }),
                h('div', {
                  class: 'list-item-sub',
                  text: `${movement.typeLabel} · ${movement.prevStock} → ${movement.newStock} · ${relativeTime(movement.movedAt)}`,
                }),
              ),
              h(
                'div',
                { class: 'list-item-side' },
                h('div', {
                  class: 'list-item-amount',
                  style: { color: movement.delta >= 0 ? 'var(--green-700)' : 'var(--muted)' },
                  text: `${movement.delta >= 0 ? '+' : ''}${movement.delta}`,
                }),
              ),
            ),
          ),
        )
      : emptyState({ icon: 'history', title: 'No stock movement yet', message: 'Restocks, sales and corrections appear here.' }),
  );

  const alertFeed = card(
    'Alert delivery log',
    h('a', { class: 'link-btn small', href: '#/low-stock' }, 'Manage →'),
    data.alerts.length
      ? h(
          'div',
          { class: 'list' },
          data.alerts.map((alert) => {
            const status = alert.status;
            return h(
              'div',
              { class: 'list-item' },
              h(
                'span',
                { class: `icon-dot ${status === 'sent' ? 'icon-dot--in' : status === 'failed' ? 'icon-dot--warn' : 'icon-dot--amber'}` },
                svgIcon(status === 'sent' ? 'send' : status === 'failed' ? 'alert' : 'message', 15),
              ),
              h(
                'div',
                { class: 'list-item-main' },
                h('div', { class: 'list-item-title', text: alert.product_name }),
                h('div', {
                  class: 'list-item-sub',
                  text: `${alert.status === 'sent' ? 'Sent' : alert.status === 'failed' ? 'Failed' : 'Simulated'} · ${alert.channel} · ${alert.phone} · ${relativeTime(alert.created_at)}`,
                }),
              ),
              h(
                'div',
                { class: 'list-item-side' },
                h('span', { class: `alert-status alert-status--${status}` }, status === 'sent' ? 'Sent' : status === 'failed' ? 'Failed' : 'Simulated'),
              ),
            );
          }),
        )
      : h(
          'div',
          { class: 'card-body' },
          h(
            'div',
            { class: 'notice notice--info' },
            svgIcon('info', 16),
            h(
              'div',
              null,
              'No alerts have fired yet. When a product falls below its minimum stock, the message below is delivered to the configured number and logged here.',
            ),
          ),
        ),
    h(
      'div',
      { class: 'card-body', style: { 'border-top': '1px solid var(--line)' } },
      h('div', { class: 'field-label', style: { 'margin-bottom': '6px' } }, 'Message template'),
      h(
        'div',
        { class: 'alert-preview' },
        `LOW STOCK ALERT!\nProduct: [Product Name]\nProducer: [Producer Name]\nRemaining Stock: 8 Pieces.\nPlease restock this product.`,
      ),
    ),
  );

  page.appendChild(h('div', { class: 'two-col' }, stockCard, alertFeed));

  /* ------------------------------ top sellers --------------------------- */
  if (data.topProducts.length) {
    page.appendChild(
      card(
        'Top sellers (all time)',
        h('a', { class: 'link-btn small', href: '#/reports' }, 'Reports →'),
        h(
          'div',
          { class: 'card-body' },
          h(
            'div',
            { class: 'bar-list' },
            data.topProducts.map((product, index) => {
              const max = Math.max(...data.topProducts.map((p) => p.revenue), 1);
              return h(
                'div',
                { class: 'bar-row' },
                h(
                  'div',
                  { class: 'bar-row-top' },
                  h('span', null, h('strong', { text: `${index + 1}. ${product.name}` }), h('span', { class: 'muted', text: ` · ${product.quantity} sold` })),
                  h('span', { class: 'nowrap', text: money(product.revenue, cur()) }),
                ),
                h('div', { class: 'bar-track' }, h('i', { style: { width: `${Math.max((product.revenue / max) * 100, 2)}%` } })),
              );
            }),
          ),
        ),
      ),
    );
  }

  outlet.replaceChildren(page);

  async function render() {
    const fresh = await api.dashboard();
    setState({ lowStockCount: fresh.stats.lowStock, summary: fresh.stats });
    updateLowBadge(fresh.stats.lowStock);
    // Re-running the view keeps a single code path for refresh.
    return dashboardView({ outlet, navigate });
  }

  return null;
}

function greetingText() {
  const hour = new Date().getHours();
  if (hour < 12) return { title: 'Good morning', subtitle: 'Here is how the shop is doing' };
  if (hour < 17) return { title: 'Good afternoon', subtitle: 'Here is how the shop is doing' };
  return { title: 'Good evening', subtitle: 'Here is how the shop is doing' };
}

function card(title, action, ...content) {
  return h(
    'div',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', { text: title }), action || null),
    ...content,
  );
}

function trendCard(trend, currency) {
  const max = Math.max(...trend.map((d) => d.revenue), 1);
  const total = trend.reduce((sum, d) => sum + d.revenue, 0);
  return h(
    'div',
    { class: 'card' },
    h(
      'div',
      { class: 'card-head' },
      h('h3', { text: 'Revenue · last 14 days' }),
      h('span', { class: 'badge badge--blue badge--dotless' }, `${compactMoney(total, currency)} total`),
    ),
    h(
      'div',
      { class: 'card-body' },
      h(
        'div',
        { class: 'trend-bars' },
        trend.map((day) =>
          h(
            'div',
            {
              class: `trend-bar${day.revenue ? '' : ' is-empty'}`,
              title: `${shortDate(day.date)} · ${money(day.revenue, currency)} · ${day.quantity} pcs`,
            },
            h('i', { style: { height: `${Math.max((day.revenue / max) * 100, day.revenue ? 6 : 2)}%` } }),
          ),
        ),
      ),
      h(
        'div',
        { class: 'trend-labels' },
        h('span', { text: shortDate(trend[0]?.date) }),
        h('span', { text: `Peak ${money(max === 1 ? 0 : max, currency)}` }),
        h('span', { text: 'Today' }),
      ),
    ),
  );
}

function quickActionsCard(data, navigate) {
  const actions = [
    {
      label: 'Add new product',
      desc: 'Photos, pricing and stock',
      icon: 'plus',
      go: '#/products/new',
    },
    { label: 'Record a sale', desc: 'Pick a product and sell', icon: 'cart', go: '#/products' },
    { label: 'Restock items', desc: 'Add stock in bulk', icon: 'truck', go: '#/stock' },
    { label: 'Export sales', desc: 'CSV for any date range', icon: 'download', go: '#/reports' },
  ];
  return h(
    'div',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', { text: 'Quick actions' })),
    h(
      'div',
      { class: 'card-body', style: { display: 'grid', gap: '8px' } },
      actions.map((action) =>
        h(
          'a',
          {
            class: 'list-item',
            href: action.go,
            style: {
              border: '1px solid var(--line)',
              'border-radius': '10px',
              padding: '10px 12px',
              'text-decoration': 'none',
              color: 'inherit',
            },
          },
          h('span', { class: 'stat-icon' }, svgIcon(action.icon, 16)),
          h(
            'div',
            { class: 'list-item-main' },
            h('div', { class: 'list-item-title', text: action.label }),
            h('div', { class: 'list-item-sub', text: action.desc }),
          ),
          svgIcon('chevronRight', 16),
        ),
      ),
      h('div', { class: 'divider', style: { margin: '4px 0' } }),
      h(
        'div',
        { class: 'row', style: { 'justify-content': 'space-between' } },
        h('span', { class: 'small muted' }, `${num(data.stats.totalSales)} lifetime sales`),
        h('span', { class: 'small muted' }, data.lastUpdated ? `Updated ${relativeTime(data.stats.lastUpdated)}` : 'No updates yet'),
      ),
    ),
  );
}
