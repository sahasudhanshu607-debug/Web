/** Product detail — gallery, live stock, dedicated sell panel, history. */

import {
  h,
  svgIcon,
  money,
  num,
  dateLabel,
  dateTimeLabel,
  timeLabel,
  relativeTime,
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
} from '../core/ui.js';
import { openSellModal } from '../components/sell-modal.js';

export async function productDetailView({ outlet, params, navigate }) {
  const productId = Number(params.id);
  if (!Number.isInteger(productId) || productId <= 0) {
    outlet.replaceChildren(emptyState({ icon: 'alert', title: 'Product not found', message: 'The link is not valid.' }));
    return;
  }

  setPageChrome({ title: 'Product', subtitle: 'Loading…' });
  outlet.replaceChildren(h('div', { class: 'page' }, h('div', { class: 'skeleton', style: { height: '320px', 'border-radius': '16px' } })));

  let product;
  let history;
  try {
    [product, history] = await Promise.all([api.product(productId), api.productHistory(productId, { limit: 30 })]);
  } catch (error) {
    outlet.replaceChildren(
      h(
        'div',
        { class: 'page' },
        emptyState({
          icon: 'alert',
          title: error.status === 404 ? 'This product was removed' : 'Could not load product',
          message: errorText(error),
          action: h('a', { class: 'btn btn--primary', href: '#/products' }, svgIcon('arrowLeft', 16), 'Back to products'),
        }),
      ),
    );
    return;
  }

  setPageChrome({ title: product.name, subtitle: `${product.producer || 'No producer'} · ${product.sku}` });
  let activePhoto = 0;

  /* -------------------------------- gallery ------------------------------- */
  const mainImage = h('img', {
    src: product.photos[0]?.url || '',
    alt: `${product.name} photo`,
    loading: 'eager',
  });
  const galleryMain = h(
    'div',
    { class: 'gallery-main' },
    product.photos.length ? mainImage : h('div', { class: 'no-photo', style: { display: 'grid', 'place-items': 'center', height: '100%', color: 'var(--muted-2)' } }, svgIcon('image', 34)),
  );

  const thumbButtons = product.photos.map((photo, index) =>
    h(
      'button',
      {
        type: 'button',
        class: index === 0 ? 'is-active' : '',
        'aria-label': `Show photo ${index + 1}`,
        on: {
          click: () => {
            activePhoto = index;
            mainImage.src = photo.url;
            for (const btn of thumbButtons) btn.classList.toggle('is-active', btn === thumbButtons[index]);
          },
        },
      },
      h('img', { src: photo.url, alt: '', loading: 'lazy' }),
    ),
  );

  const galleryCard = h(
    'div',
    { class: 'card' },
    h(
      'div',
      { class: 'card-body' },
      h(
        'div',
        { class: 'gallery' },
        galleryMain,
        product.photos.length > 1 ? h('div', { class: 'gallery-thumbs' }, thumbButtons) : null,
        h(
          'div',
          { class: 'row', style: { 'justify-content': 'space-between' } },
          h('span', { class: 'small muted', text: `${product.photos.length} photo${product.photos.length === 1 ? '' : 's'} · stored permanently` }),
          h('a', { class: 'link-btn small', href: `#/product/${product.id}/edit` }, 'Manage photos'),
        ),
      ),
    ),
  );

  /* ------------------------------ stock hero ------------------------------ */
  const stockStatus = product.stock <= 0 ? 'is-out' : product.stock < product.minStock ? 'is-low' : '';
  const stockHero = h(
    'div',
    { class: `stock-hero ${stockStatus}` },
    h(
      'div',
      null,
      h('div', { class: 'label', text: product.stock <= 0 ? 'Out of stock' : product.stock < product.minStock ? 'Low stock' : 'Available stock' }),
      h('div', { class: 'big', text: num(product.stock) }),
      h('div', { class: 'small muted', text: `Minimum alert level: ${product.minStock} pcs` }),
    ),
    statusBadge(product),
  );

  /* ------------------------------- sell panel ----------------------------- */
  const sellPanel = buildSellPanel(product);

  /* -------------------------------- details ------------------------------ */
  const detailsCard = h(
    'div',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', { text: 'Product information' })),
    h(
      'div',
      { class: 'card-body', style: { display: 'grid', gap: '14px' } },
      h(
        'dl',
        { class: 'meta-grid' },
        meta('SKU', product.sku),
        meta('Producer / manufacturer', product.producer || '—'),
        meta('Added', dateLabel(product.addedAt)),
        meta('Last updated', relativeTime(product.updatedAt)),
        meta('Purchase price', money(product.purchasePrice, state.currency)),
        meta('Selling price', money(product.sellingPrice, state.currency)),
        meta('Stock value (cost)', money(product.stockValue, state.currency)),
        meta('Retail value', money(product.retailValue, state.currency)),
      ),
      product.description
        ? h('div', null, h('div', { class: 'field-label', style: { 'margin-bottom': '4px' } }, 'Description'), h('p', { class: 'muted', style: { 'font-size': '13.5px', 'white-space': 'pre-wrap' }, text: product.description }))
        : h('p', { class: 'small muted', text: 'No description yet. Use Edit product to add one.' }),
      h(
        'div',
        { class: 'row', style: { 'justify-content': 'space-between', 'border-top': '1px solid var(--line)', 'padding-top': '12px' } },
        h(
          'div',
          null,
          h('div', { class: 'field-label', text: 'Profit per unit' }),
          h('div', { style: { 'font-weight': '650' }, text: `${money(product.margin, state.currency)}${product.marginPercent !== null ? ` · ${product.marginPercent}%` : ''}` }),
        ),
        h(
          'button',
          {
            class: 'btn btn--sm',
            type: 'button',
            on: { click: () => openThresholdModal(product) },
          },
          svgIcon('bell', 15),
          'Alert threshold',
        ),
      ),
    ),
  );

  /* -------------------------------- history ------------------------------- */
  const historyCard = h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('h3', { text: 'Sales history' }), h('span', { class: 'small muted', text: `${history.totals.transactions} completed · ${history.totals.quantity} pcs · ${money(history.totals.revenue, state.currency)}` })));

  const historyBody = h('div', null);
  historyCard.appendChild(historyBody);

  const movementsCard = h(
    'div',
    { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', { text: 'Stock movements' }), h('a', { class: 'link-btn small', href: `#/stock-history?productId=${product.id}` }, 'Full history →')),
  );
  movementsCard.appendChild(
    history.movements.length
      ? h(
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
                h('th', { text: 'When' }),
                h('th', { text: 'Activity' }),
                h('th', { class: 'num', text: 'Previous' }),
                h('th', { class: 'num', text: 'Added' }),
                h('th', { class: 'num', text: 'Sold' }),
                h('th', { class: 'num', text: 'Updated' }),
              ),
            ),
            h(
              'tbody',
              null,
              history.movements.slice(0, 8).map((movement) =>
                h(
                  'tr',
                  null,
                  h('td', { class: 'nowrap' }, h('div', { text: dateLabel(movement.movedAt) }), h('div', { class: 'small muted', text: timeLabel(movement.movedAt) })),
                  h('td', null, h('span', { class: 'badge badge--neutral badge--dotless' }, movement.typeLabel)),
                  h('td', { class: 'num', text: num(movement.prevStock) }),
                  h('td', { class: 'num', style: { color: movement.added ? 'var(--green-700)' : 'var(--muted-2)' }, text: movement.added ? `+${movement.added}` : '—' }),
                  h('td', { class: 'num', style: { color: movement.sold ? 'var(--blue-700)' : 'var(--muted-2)' }, text: movement.sold ? `−${movement.sold}` : '—' }),
                  h('td', { class: 'num' }, h('strong', { text: num(movement.newStock) })),
                ),
              ),
            ),
          ),
        )
      : emptyState({ icon: 'history', title: 'No stock movements', message: 'Sales and restocks for this product appear here.' }),
  );

  const layout = h(
    'div',
    { class: 'page' },
    pageHeader({
      title: product.name,
      subtitle: `${product.producer || 'No producer'} · ${product.sku} · added ${dateLabel(product.addedAt)}`,
      actions: h(
        'div',
        { class: 'page-actions' },
        h('a', { class: 'btn', href: '#/products' }, svgIcon('arrowLeft', 16), 'All products'),
        h('a', { class: 'btn', href: `#/product/${product.id}/edit` }, svgIcon('edit', 16), 'Edit product'),
        h('button', { class: 'btn btn--danger-ghost', type: 'button', on: { click: () => removeProduct() } }, svgIcon('trash', 16), 'Remove'),
      ),
    }),
    h(
      'div',
      { class: 'detail-layout' },
      h('div', { class: 'stack' }, galleryCard, detailsCard),
      h(
        'div',
        { class: 'stack' },
        h(
          'div',
          { class: 'card' },
          h(
            'div',
            { class: 'card-body', style: { display: 'grid', gap: '14px' } },
            h(
              'div',
              null,
              h('h2', { style: { 'font-size': '22px', 'letter-spacing': '-.025em', 'line-height': '1.2' }, text: product.name }),
              h('div', { class: 'muted', style: { 'margin-top': '3px' }, text: product.producer || 'No producer set' }),
            ),
            stockHero,
            h(
              'div',
              { class: 'price-panel' },
              h('div', { class: 'price-box' }, h('div', { class: 'label', text: 'Purchase price' }), h('div', { class: 'value', text: money(product.purchasePrice, state.currency) })),
              h('div', { class: 'price-box price-box--blue' }, h('div', { class: 'label', text: 'Selling price' }), h('div', { class: 'value', text: money(product.sellingPrice, state.currency) })),
            ),
            sellPanel,
          ),
        ),
        h(
          'div',
          { class: 'card' },
          h('div', { class: 'card-head' }, h('h3', { text: 'Stock tools' })),
          h(
            'div',
            { class: 'card-body row' },
            h('button', { class: 'btn', type: 'button', on: { click: () => openRestockModal(product) } }, svgIcon('truck', 16), 'Add stock'),
            h('button', { class: 'btn', type: 'button', on: { click: () => openThresholdModal(product) } }, svgIcon('bell', 16), 'Low-stock threshold'),
          ),
        ),
      ),
    ),
    historyCard,
    movementsCard,
  );

  // Ignore if the user already navigated away while we were fetching.
  if (`#${window.location.hash.replace(/^#/, '')}` !== `#/product/${productId}`) return;
  outlet.replaceChildren(layout);
  paintHistory(history.sales);

  /* -------------------------------- helpers ------------------------------- */

  function paintHistory(sales) {
    if (!sales.length) {
      historyBody.replaceChildren(
        emptyState({
          icon: 'cart',
          title: 'Not sold yet',
          message: 'Sales of this product will be listed here with date, time, quantity and amount.',
        }),
      );
      return;
    }
    historyBody.replaceChildren(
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
              h('th', { class: 'num', text: 'Qty' }),
              h('th', { class: 'num', text: 'Unit price' }),
              h('th', { class: 'num', text: 'Total' }),
              h('th', { text: 'Status' }),
              h('th', { text: 'Note' }),
            ),
          ),
          h(
            'tbody',
            null,
            sales.map((sale) =>
              h(
                'tr',
                { class: sale.cancelled ? 'row-cancelled' : '' },
                h(
                  'td',
                  { class: 'nowrap' },
                  h('div', { text: dateLabel(sale.soldAt) }),
                  h('div', { class: 'small muted', text: timeLabel(sale.soldAt) }),
                ),
                h('td', { class: 'num', text: num(sale.quantity) }),
                h('td', { class: 'num', text: money(sale.unitPrice, state.currency) }),
                h('td', { class: 'num' }, h('strong', { text: money(sale.total, state.currency) })),
                h('td', null, sale.cancelled ? h('span', { class: 'badge badge--neutral' }, 'Cancelled') : h('span', { class: 'badge badge--ok' }, 'Completed')),
                h('td', { class: 'small muted', text: sale.note || '—' }),
              ),
            ),
          ),
        ),
      ),
    );
  }

  function buildSellPanel(current) {
    const qtyInput = h('input', {
      class: 'input',
      type: 'text',
      inputmode: 'numeric',
      value: '1',
      'aria-label': 'Quantity to sell',
    });
    const priceInput = h('input', {
      class: 'input',
      type: 'text',
      inputmode: 'decimal',
      value: Number(current.sellingPrice).toFixed(2),
      'aria-label': 'Selling price per unit',
    });
    const totalOut = h('span', { class: 'amount', text: money(current.sellingPrice, state.currency) });
    const stockAfter = h('span', { class: 'hint' });
    const errorBox = h('div', { class: 'form-error', hidden: true });

    const recalc = () => {
      const qty = Math.max(0, Math.floor(Number(qtyInput.value.replace(/[^\d]/g, '')) || 0));
      const price = Math.max(0, Number(priceInput.value.replace(/[^\d.]/g, '')) || 0);
      totalOut.textContent = money(qty * price, state.currency);
      const after = current.stock - qty;
      stockAfter.textContent =
        after < 0
          ? `Only ${current.stock} in stock`
          : `Stock after sale: ${after} pcs${after < current.minStock ? ' · will trigger a low-stock alert' : ''}`;
      stockAfter.style.color = after < 0 ? 'var(--red-700)' : after < current.minStock ? 'var(--amber-600)' : '';
      if (after < 0) {
        errorBox.replaceChildren(svgIcon('alert', 16), h('span', { text: `You cannot sell more than ${current.stock} pieces.` }));
        errorBox.hidden = false;
      } else {
        errorBox.hidden = true;
      }
    };

    qtyInput.addEventListener('input', recalc);
    priceInput.addEventListener('input', recalc);

    const sellBtn = h(
      'button',
      {
        class: 'btn btn--primary btn--lg',
        type: 'button',
        style: { width: '100%' },
        on: {
          click: () => openSellModal(current, { onComplete: () => afterChange() }),
        },
      },
      svgIcon('cart', 17),
      'Sell product',
    );

    recalc();

    return h(
      'div',
      { class: 'sell-panel' },
      h(
        'div',
        { class: 'row--between', style: { display: 'flex', 'align-items': 'center', gap: '8px' } },
        h('div', null, h('div', { style: { 'font-weight': '640' }, text: 'Sell this product' }), h('div', { class: 'small muted', text: 'Stock updates and the sale is saved instantly' })),
        current.stock <= 0 ? h('span', { class: 'badge badge--out' }, 'Out of stock') : null,
      ),
      errorBox,
      h(
        'div',
        { class: 'form-grid form-grid--2' },
        h('div', { class: 'field' }, h('label', { text: 'Quantity' }), qtyInput),
        h('div', { class: 'field' }, h('label', { text: 'Selling price (per unit)' }), priceInput),
      ),
      h('div', { class: 'total-row' }, h('span', { class: 'label', text: 'Estimated total' }), totalOut),
      stockAfter,
      sellBtn,
      current.stock <= 0
        ? h('a', { class: 'btn btn--sm', href: '#/stock', style: { 'justify-self': 'start' } }, svgIcon('truck', 15), 'Restock this product')
        : null,
    );
  }

  function openRestockModal(current) {
    const qty = h('input', { class: 'input', type: 'number', min: '1', value: '10', 'aria-label': 'Quantity to add' });
    const note = h('input', { class: 'input', placeholder: 'e.g. Supplier delivery — bill 4821', 'aria-label': 'Note' });
    const modal = openModal({
      title: 'Add stock',
      subtitle: `${current.name} · currently ${current.stock} pcs`,
      body: h(
        'div',
        { class: 'stack' },
        h('div', { class: 'field' }, h('label', { text: 'Quantity received' }), qty),
        h('div', { class: 'field' }, h('label', { text: 'Note (optional)' }), note),
        h('p', { class: 'small muted', text: 'This creates a dated stock-history entry and clears the low-stock alert once the quantity is at or above the threshold.' }),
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
                  await api.addStock(current.id, { action: 'add', quantity: Number(qty.value), note: note.value });
                  modal.close('restocked');
                  notifySuccess(`${qty.value} pcs added to ${current.name}.`, 'Stock updated');
                  afterChange();
                } catch (error) {
                  notifyError(errorText(error), 'Could not add stock');
                  button.classList.remove('is-loading');
                  button.disabled = false;
                }
              },
            },
          },
          svgIcon('truck', 16),
          'Add stock',
        ),
      ],
    });
  }

  function openThresholdModal(current) {
    const input = h('input', { class: 'input', type: 'number', min: '0', value: String(current.minStock), 'aria-label': 'Minimum stock alert' });
    const modal = openModal({
      title: 'Low-stock alert threshold',
      subtitle: 'Alerts fire when stock drops below this quantity',
      body: h(
        'div',
        { class: 'stack' },
        h('div', { class: 'field' }, h('label', { text: 'Minimum stock (pieces)' }), input),
        h('div', { class: 'notice notice--info' }, svgIcon('info', 16), h('div', null, 'Default is 12 pieces. The alert is sent once per low-stock episode: after restocking above the threshold, it can fire again.')),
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
                  await api.setThreshold(current.id, Number(input.value));
                  modal.close();
                  notifySuccess('Threshold saved.', 'Settings updated');
                  afterChange();
                } catch (error) {
                  notifyError(errorText(error));
                  button.classList.remove('is-loading');
                  button.disabled = false;
                }
              },
            },
          },
          'Save threshold',
        ),
      ],
    });
  }

  async function removeProduct() {
    const ok = await confirmDialog({
      title: `Remove “${product.name}”?`,
      message: 'The product and its photos are deleted permanently. Past sales and stock history stay in your records.',
      confirmLabel: 'Remove product',
      requireText: { value: product.name, label: `Type “${product.name}” to confirm` },
    });
    if (!ok) return;
    try {
      await api.deleteProduct(product.id, product.name);
      notifySuccess('Product removed.', 'Deleted');
      emitDataChanged({ type: 'product-deleted', id: product.id });
      window.location.hash = '#/products';
    } catch (error) {
      notifyError(errorText(error), 'Could not remove');
    }
  }

  async function afterChange() {
    emitDataChanged({ type: 'stock', productId: product.id });
    navigate(`/product/${product.id}`, { silent: true });
    const { render } = await import('../core/router.js');
    await render();
  }

  const unsubscribe = onDataChanged((detail) => {
    if (detail?.type === 'sale' || detail?.type === 'stock') {
      // The current page already re-renders through afterChange; ignore self events.
    }
  });

  return () => unsubscribe();
}

function meta(label, value) {
  return h('div', null, h('dt', { text: label }), h('dd', { text: value }));
}
