/** All Products — searchable, filterable catalogue with inline quick sell. */

import {
  h,
  svgIcon,
  money,
  num,
  debounce,
  dateLabel,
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
  pageHeader,
  confirmDialog,
} from '../core/ui.js';
import { openSellModal } from '../components/sell-modal.js';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'available', label: 'In stock' },
  { id: 'low', label: 'Low stock' },
  { id: 'out', label: 'Out of stock' },
];

const SORTS = [
  { id: 'newest', label: 'Newest first' },
  { id: 'oldest', label: 'Oldest first' },
  { id: 'stock_asc', label: 'Stock: low → high' },
  { id: 'stock_desc', label: 'Stock: high → low' },
  { id: 'name_asc', label: 'Name A → Z' },
  { id: 'price_desc', label: 'Price: high → low' },
];

export async function productsView({ outlet, query, navigate }) {
  setPageChrome({ title: 'All Products', subtitle: 'Search, filter and manage your catalogue' });

  const viewState = {
    q: query.get('q') || '',
    filter: query.get('filter') || 'all',
    sort: query.get('sort') || 'newest',
    producer: query.get('producer') || '',
    layout: localStorage.getItem('stockroom.products.layout') || 'grid',
  };

  let data = { items: [], total: 0, producers: [] };
  let loading = true;
  let requestId = 0;

  const gridHost = h('div', { 'aria-live': 'polite', 'aria-busy': 'true' });
  const countLabel = h('span', { class: 'small muted' });
  const chipsHost = h('div', { class: 'chips' });

  const searchInput = h('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Search by product, producer or SKU…',
    value: viewState.q,
    'aria-label': 'Search products',
    'data-global-search': '',
    autocomplete: 'off',
  });

  const producerSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Filter by producer' },
    h('option', { value: '', text: 'All producers' }),
  );

  const sortSelect = h(
    'select',
    { class: 'select', 'aria-label': 'Sort products' },
    SORTS.map((sort) => h('option', { value: sort.id, text: sort.label, selected: sort.id === viewState.sort })),
  );

  const layoutSwitch = h(
    'div',
    { class: 'segmented', role: 'group', 'aria-label': 'Layout' },
    [
      { id: 'grid', icon: 'grid', label: 'Grid view' },
      { id: 'list', icon: 'list', label: 'List view' },
    ].map((option) =>
      h(
        'button',
        {
          type: 'button',
          class: viewState.layout === option.id ? 'is-active' : '',
          'aria-label': option.label,
          title: option.label,
          on: {
            click: () => {
              viewState.layout = option.id;
              localStorage.setItem('stockroom.products.layout', option.id);
              for (const btn of layoutSwitch.children) btn.classList.toggle('is-active', btn === option.id);
              paint();
            },
          },
        },
        svgIcon(option.icon, 16),
      ),
    ),
  );

  const toolbar = h(
    'div',
    { class: 'toolbar' },
    h('div', { class: 'search' }, svgIcon('search', 17), searchInput),
    producerSelect,
    sortSelect,
    layoutSwitch,
  );

  const page = h(
    'div',
    { class: 'page' },
    pageHeader({
      title: 'All Products',
      subtitle: 'Every product with photos, producer, pricing and live stock.',
      actions: [
        h('a', { class: 'btn', href: '#/stock' }, svgIcon('truck', 16), 'Restock'),
        h('a', { class: 'btn btn--primary', href: '#/products/new' }, svgIcon('plus', 16), 'Add product'),
      ],
    }),
    h(
      'div',
      { class: 'card' },
      toolbar,
      h('div', { class: 'toolbar', style: { 'border-bottom': '1px solid var(--line)' } }, chipsHost, h('span', { class: 'spacer' }), countLabel),
      gridHost,
    ),
  );

  outlet.replaceChildren(page);

  async function load({ quiet = false } = {}) {
    loading = true;
    const id = ++requestId;
    if (!quiet) gridHost.replaceChildren(skeletonGrid(viewState.layout));
    gridHost.setAttribute('aria-busy', 'true');
    try {
      const result = await api.products({
        q: viewState.q,
        filter: viewState.filter,
        sort: viewState.sort,
        producer: viewState.producer,
        limit: 400,
      });
      if (id !== requestId) return;
      data = result;
    } catch (error) {
      if (id !== requestId) return;
      gridHost.replaceChildren(
        emptyState({
          icon: 'wifiOff',
          title: 'Could not load products',
          message: errorText(error),
          action: h('button', { class: 'btn', on: { click: () => load() } }, svgIcon('refresh', 16), 'Retry'),
        }),
      );
      return;
    } finally {
      loading = false;
      gridHost.setAttribute('aria-busy', 'false');
    }
    paint();
    syncUrl();
  }

  function counts() {
    const items = data.items;
    return {
      all: data.total,
      available: items.filter((p) => !p.isLow).length,
      low: items.filter((p) => p.isLow).length,
      out: items.filter((p) => p.isOut).length,
    };
  }

  function paintChips() {
    const c = counts();
    chipsHost.replaceChildren(
      ...FILTERS.map((filter) =>
        h(
          'button',
          {
            type: 'button',
            class: `chip${viewState.filter === filter.id ? ' is-active' : ''}`,
            'aria-pressed': String(viewState.filter === filter.id),
            on: {
              click: () => {
                viewState.filter = filter.id;
                if (!viewState.q && !viewState.producer) load();
                else paint();
                paintChips();
              },
            },
          },
          filter.label,
          h('span', { class: 'count', text: String(c[filter.id] ?? '') }),
        ),
      ),
    );
    countLabel.textContent = `${num(data.items.length)} of ${num(data.total)} product${data.total === 1 ? '' : 's'}`;
  }

  function visibleItems() {
    const q = viewState.q.trim().toLowerCase();
    const producer = viewState.producer.toLowerCase();
    return data.items.filter((p) => {
      if (q && !(`${p.name} ${p.producer} ${p.sku}`.toLowerCase().includes(q))) return false;
      if (producer && p.producer.toLowerCase() !== producer) return false;
      if (viewState.filter === 'low' && !p.isLow) return false;
      if (viewState.filter === 'out' && !p.isOut) return false;
      if (viewState.filter === 'available' && p.isLow) return false;
      return true;
    });
  }

  function paint() {
    paintChips();
    const items = visibleItems();
    if (!items.length) {
      gridHost.replaceChildren(
        emptyState({
          icon: 'box',
          title: data.total === 0 ? 'No products yet' : 'No products match these filters',
          message:
            data.total === 0
              ? 'Add your first product with photos, pricing and opening stock — it takes about a minute.'
              : 'Try a different search term, producer or stock filter.',
          action:
            data.total === 0
              ? h('a', { class: 'btn btn--primary', href: '#/products/new' }, svgIcon('plus', 16), 'Add first product')
              : h(
                  'button',
                  {
                    class: 'btn',
                    on: {
                      click: () => {
                        viewState.q = '';
                        viewState.filter = 'all';
                        viewState.producer = '';
                        searchInput.value = '';
                        producerSelect.value = '';
                        load();
                      },
                    },
                  },
                  'Clear filters',
                ),
        }),
      );
      return;
    }
    if (viewState.layout === 'list') gridHost.replaceChildren(listTable(items));
    else gridHost.replaceChildren(h('div', { class: 'product-grid' }, items.map(productCard)));
  }

  function productCard(product) {
    const pct = Math.min(100, Math.round((product.stock / Math.max(product.minStock * 3, 1)) * 100));
    return h(
      'article',
      { class: 'product-card' },
      h(
        'a',
        {
          class: 'product-photo',
          href: `#/product/${product.id}`,
          'aria-label': `Open ${product.name}`,
        },
        product.photo
          ? h('img', { src: product.photo, alt: `${product.name} photo`, loading: 'lazy' })
          : h('div', { class: 'no-photo' }, svgIcon('image', 26), h('span', { text: 'No photo' })),
        statusBadge(product),
        product.photos?.length > 1
          ? h('span', { class: 'photo-count' }, svgIcon('camera', 12), String(product.photos.length))
          : null,
      ),
      h(
        'div',
        { class: 'product-body' },
        h('a', { class: 'product-name', href: `#/product/${product.id}`, style: { color: 'inherit' }, text: product.name }),
        h('div', { class: 'product-producer', text: product.producer || 'No producer set' }),
        h(
          'div',
          { class: 'product-meta' },
          h('span', { class: 'price', text: money(product.sellingPrice, state.currency) }),
          h('span', { class: 'price-old', text: money(product.purchasePrice, state.currency) }),
        ),
        h(
          'div',
          { class: 'stock-row' },
          h('span', { text: `Stock ${num(product.stock)}` }),
          h('span', { text: `Min ${product.minStock}` }),
        ),
        h(
          'div',
          { class: `stock-meter ${stockClass(product.stock, product.minStock)}` },
          h('i', { style: { width: `${Math.max(pct, 3)}%` } }),
        ),
      ),
      h(
        'div',
        { class: 'product-actions' },
        h(
          'button',
          {
            class: 'btn btn--sm btn--primary',
            type: 'button',
            disabled: product.stock <= 0,
            title: product.stock <= 0 ? 'Out of stock — restock first' : `Sell ${product.name}`,
            on: {
              click: () =>
                openSellModal(product, {
                  onComplete: () => {
                    emitDataChanged({ type: 'sale' });
                    load({ quiet: true });
                  },
                }),
            },
          },
          svgIcon('cart', 15),
          'Sell',
        ),
        h(
          'a',
          {
            class: 'btn btn--sm',
            href: `#/product/${product.id}/edit`,
            title: `Edit ${product.name}`,
            'aria-label': `Edit ${product.name}`,
          },
          svgIcon('edit', 15),
        ),
      ),
    );
  }

  function listTable(items) {
    return h(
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
            h('th', { text: 'SKU' }),
            h('th', { text: 'Producer' }),
            h('th', { class: 'num', text: 'Purchase' }),
            h('th', { class: 'num', text: 'Selling' }),
            h('th', { class: 'num', text: 'Stock' }),
            h('th', { text: 'Status' }),
            h('th', { text: 'Added' }),
            h('th', { class: 'actions-cell', text: 'Actions' }),
          ),
        ),
        h(
          'tbody',
          null,
          items.map((product) =>
            h(
              'tr',
              null,
              h(
                'td',
                null,
                h(
                  'a',
                  { class: 'cell-product', href: `#/product/${product.id}`, style: { 'text-decoration': 'none', color: 'inherit' } },
                  product.photo
                    ? h('img', { src: product.photo, alt: '', loading: 'lazy' })
                    : h('span', { class: 'thumb', style: { display: 'grid', 'place-items': 'center' } }, svgIcon('image', 16)),
                  h(
                    'span',
                    null,
                    h('span', { class: 'cell-product-name', text: product.name }),
                    h('span', { class: 'cell-product-sub', text: money(product.sellingPrice, state.currency) }),
                  ),
                ),
              ),
              h('td', { class: 'mono muted', text: product.sku }),
              h('td', { text: product.producer || '—' }),
              h('td', { class: 'num', text: money(product.purchasePrice, state.currency) }),
              h('td', { class: 'num', text: money(product.sellingPrice, state.currency) }),
              h(
                'td',
                { class: 'num' },
                h('strong', { text: num(product.stock) }),
                h('span', { class: 'muted small', text: ` / min ${product.minStock}` }),
              ),
              h('td', null, statusBadge(product)),
              h('td', { class: 'small muted nowrap', text: dateLabel(product.addedAt) }),
              h(
                'td',
                { class: 'actions-cell' },
                h(
                  'button',
                  {
                    class: 'btn btn--sm btn--primary',
                    type: 'button',
                    disabled: product.stock <= 0,
                    on: {
                      click: () =>
                        openSellModal(product, {
                          onComplete: () => {
                            emitDataChanged({ type: 'sale' });
                            load({ quiet: true });
                          },
                        }),
                    },
                  },
                  'Sell',
                ),
                h('a', { class: 'btn btn--sm', href: `#/product/${product.id}/edit` }, 'Edit'),
                h(
                  'button',
                  {
                    class: 'btn btn--sm btn--danger-ghost',
                    type: 'button',
                    'aria-label': `Remove ${product.name}`,
                    on: {
                      click: async () => {
                        const removed = await confirmProductRemoval(product);
                        if (removed) load({ quiet: true });
                      },
                    },
                  },
                  svgIcon('trash', 15),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  function syncUrl() {
    const params = new URLSearchParams();
    if (viewState.q) params.set('q', viewState.q);
    if (viewState.filter !== 'all') params.set('filter', viewState.filter);
    if (viewState.sort !== 'newest') params.set('sort', viewState.sort);
    if (viewState.producer) params.set('producer', viewState.producer);
    const next = `#/products${params.toString() ? `?${params}` : ''}`;
    if (window.location.hash !== next) {
      window.history.replaceState(null, '', next);
    }
  }

  async function confirmProductRemoval(product) {
    const ok = await confirmDialog({
      title: `Remove “${product.name}”?`,
      message:
        'This permanently deletes the product and its photo gallery. Past sales and stock history are kept for your records. This cannot be undone.',
      details: h(
        'div',
        { class: 'receipt' },
        h('div', { class: 'receipt-row' }, h('span', { class: 'muted', text: 'SKU' }), h('span', { class: 'mono', text: product.sku })),
        h('div', { class: 'receipt-row' }, h('span', { class: 'muted', text: 'Current stock' }), h('span', { text: `${product.stock} pcs` })),
        h('div', { class: 'receipt-row' }, h('span', { class: 'muted', text: 'Stock value' }), h('span', { text: money(product.stockValue, state.currency) })),
      ),
      confirmLabel: 'Remove product',
      requireText: { value: product.name, label: `Type the product name “${product.name}” to confirm` },
    });
    if (!ok) return false;
    try {
      const result = await api.deleteProduct(product.id, product.name);
      notifySuccess(`“${result.name}” removed.`, 'Product deleted');
      emitDataChanged({ type: 'product-deleted', id: product.id });
      return true;
    } catch (error) {
      notifyError(errorText(error), 'Could not remove product');
      return false;
    }
  }

  searchInput.addEventListener(
    'input',
    debounce(() => {
      viewState.q = searchInput.value;
      load();
    }, 220),
  );

  producerSelect.addEventListener('change', () => {
    viewState.producer = producerSelect.value;
    paint();
    syncUrl();
  });

  sortSelect.addEventListener('change', () => {
    viewState.sort = sortSelect.value;
    load();
  });

  const unsubscribe = onDataChanged(() => load({ quiet: true }));
  await load();

  // Fill producer options from whatever the API returned (all producers, not filtered).
  if (data.producers) {
    producerSelect.replaceChildren(
      h('option', { value: '', text: 'All producers' }),
      ...data.producers.map((producer) =>
        h('option', { value: producer, text: producer, selected: producer === viewState.producer }),
      ),
    );
  }

  return () => {
    unsubscribe();
    searchInput.removeEventListener('input', () => {});
  };
}

function skeletonGrid(layout) {
  if (layout === 'list') {
    return h(
      'div',
      { class: 'card-body', 'aria-hidden': 'true' },
      Array.from({ length: 6 }, () => h('div', { class: 'skeleton skeleton-line', style: { height: '38px' } })),
    );
  }
  return h(
    'div',
    { class: 'product-grid', 'aria-hidden': 'true' },
    Array.from({ length: 8 }, () => h('div', { class: 'skeleton skeleton-card' })),
  );
}
