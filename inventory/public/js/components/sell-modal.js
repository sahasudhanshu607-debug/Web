/** Sell dialog — quantity, optional price override, live total, stock guard. */

import { h, svgIcon, money, num } from '../core/dom.js';
import { api } from '../core/api.js';
import { state, emitDataChanged } from '../core/store.js';
import { openModal, notifyError, notifySuccess, errorText } from '../core/ui.js';

/**
 * @param {object} product   product from the API (id, name, stock, sellingPrice…)
 * @param {object} options   { onComplete(result), suggestedQuantity }
 */
export function openSellModal(product, { onComplete, suggestedQuantity = 1 } = {}) {
  // Single source of truth for the calculation: the inputs are read on every
  // change so the total can never drift from what the operator sees.
  const initialQuantity = Math.min(Math.max(1, Number(suggestedQuantity) || 1), Math.max(product.stock, 1));
  const listPrice = Math.round((Number(product.sellingPrice) || 0) * 100) / 100;
  let priceTouched = false;

  const readQuantity = () => {
    const digits = String(qtyInput.value).replace(/[^\d]/g, '');
    return Math.max(1, Math.min(Number(digits) || 1, Math.max(product.stock, 1)));
  };
  const readPrice = () => {
    const cleaned = String(priceInput.value).replace(/[^\d.]/g, '');
    return Math.max(0, Math.round((Number(cleaned) || 0) * 100) / 100);
  };

  const errorBox = h('div', { class: 'form-error', hidden: true, role: 'alert' });

  const qtyInput = h('input', {
    class: 'input',
    id: 'sell-qty',
    type: 'text',
    inputmode: 'numeric',
    value: String(initialQuantity),
    'aria-label': 'Quantity to sell',
    autofocus: '',
  });

  const priceInput = h('input', {
    class: 'input',
    id: 'sell-price',
    type: 'text',
    inputmode: 'decimal',
    value: listPrice.toFixed(2),
    'aria-label': 'Selling price per unit',
  });

  const totalEl = h('span', { class: 'amount', text: money(initialQuantity * listPrice, state.currency) });
  const stockAfterEl = h('span', { class: 'small muted' });
  const priceNoteEl = h('span', { class: 'hint' });
  let receiptQty = null;
  let receiptTotal = null;
  const noteInput = h('input', { class: 'input', id: 'sell-note', placeholder: 'Optional note (e.g. counter sale, bill no.)', 'aria-label': 'Sale note' });

  const minusBtn = h(
    'button',
    { type: 'button', 'aria-label': 'Decrease quantity', on: { click: () => setQuantity(readQuantity() - 1) } },
    svgIcon('minus', 16),
  );
  const plusBtn = h(
    'button',
    { type: 'button', 'aria-label': 'Increase quantity', on: { click: () => setQuantity(readQuantity() + 1) } },
    svgIcon('plus', 16),
  );

  function setQuantity(next) {
    const clamped = Math.max(1, Math.min(Math.floor(Number(next)) || 1, Math.max(product.stock, 1)));
    qtyInput.value = String(clamped);
    minusBtn.disabled = clamped <= 1;
    plusBtn.disabled = clamped >= product.stock;
    updateTotals();
  }

  function updateTotals() {
    const quantity = readQuantity();
    const unitPrice = readPrice();
    const total = Math.round(quantity * unitPrice * 100) / 100;
    totalEl.textContent = money(total, state.currency);
    const after = product.stock - quantity;
    stockAfterEl.textContent = `Stock after sale: ${num(after)} of ${num(product.stock)}${
      after < product.minStock ? ' · triggers low-stock alert' : ''
    }`;
    stockAfterEl.style.color = after < product.minStock ? 'var(--red-700)' : 'var(--muted)';
    const diff = Math.round((unitPrice - listPrice) * 100) / 100;
    if (diff === 0) {
      priceNoteEl.textContent = `List price ${money(listPrice, state.currency)} — editable for discounts`;
      priceNoteEl.style.color = '';
    } else {
      priceNoteEl.textContent = `${diff > 0 ? '+' : '−'}${money(Math.abs(diff), state.currency)} vs list price ${money(listPrice, state.currency)}`;
      priceNoteEl.style.color = diff < 0 ? 'var(--amber-600)' : 'var(--green-700)';
    }
    const calc = receiptQty;
    if (calc) calc.textContent = `${quantity} × ${money(unitPrice, state.currency)}`;
    if (receiptTotal) receiptTotal.textContent = money(total, state.currency);
  }

  qtyInput.addEventListener('input', () => {
    const digits = qtyInput.value.replace(/[^\d]/g, '');
    qtyInput.value = digits;
    if (digits === '') return;
    if (Number(digits) > product.stock) {
      qtyInput.value = String(product.stock);
      showError(`Only ${product.stock} in stock.`);
    } else {
      hideError();
    }
    updateTotals();
  });
  qtyInput.addEventListener('blur', () => {
    if (!qtyInput.value) setQuantity(1);
  });

  priceInput.addEventListener('input', () => {
    priceInput.value = priceInput.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
    priceTouched = true;
    updateTotals();
  });
  priceInput.addEventListener('blur', () => {
    priceInput.value = readPrice().toFixed(2);
    updateTotals();
  });

  [qtyInput, priceInput].forEach((input) => {
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submitSale();
      }
    });
  });

  function showError(message) {
    errorBox.replaceChildren(svgIcon('alert', 16), h('span', { text: message }));
    errorBox.hidden = false;
  }
  function hideError() {
    errorBox.hidden = true;
  }

  const submitBtn = h(
    'button',
    { class: 'btn btn--primary', type: 'button', on: { click: () => submitSale() } },
    svgIcon('cart', 16),
    'Complete sale',
  );

  const body = h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'row', style: { gap: '12px', 'flex-wrap': 'nowrap', 'align-items': 'center' } },
      product.photo
        ? h('img', {
            src: product.photo,
            alt: '',
            style: {
              width: '64px',
              height: '64px',
              'border-radius': '12px',
              'object-fit': 'cover',
              'border': '1px solid var(--line)',
            },
          })
        : h('span', { class: 'thumb', style: { width: '64px', height: '64px', display: 'grid', 'place-items': 'center' } }, svgIcon('image', 22)),
      h(
        'div',
        { style: { 'min-width': '0' } },
        h('div', { style: { 'font-weight': '620', 'font-size': '15px' }, class: 'truncate', text: product.name }),
        h('div', { class: 'small muted', text: product.producer || 'No producer' }),
        h('div', { class: 'small', style: { 'margin-top': '3px' } }, h('span', { class: `badge badge--${product.stock <= 0 ? 'out' : product.stock < product.minStock ? 'low' : 'ok'}` }, `${num(product.stock)} in stock`)),
      ),
    ),
    errorBox,
    h(
      'div',
      { class: 'form-grid form-grid--2' },
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'sell-qty', text: 'Quantity' }),
        h('div', { class: 'qty-stepper' }, minusBtn, qtyInput, plusBtn),
        h('span', { class: 'hint', text: `Maximum ${num(product.stock)} available` }),
      ),
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'sell-price', text: 'Selling price (per unit)' }),
        h(
          'div',
          { class: 'input-group' },
          priceInput,
          h('span', { class: 'addon', text: 'per pc' }),
        ),
        priceNoteEl,
      ),
    ),
    h('div', { class: 'field' }, h('label', { for: 'sell-note', text: 'Note (optional)' }), noteInput),
    h('div', { class: 'total-row' }, h('span', { class: 'label', text: 'Total amount' }), totalEl),
    stockAfterEl,
    h(
      'div',
      { class: 'receipt' },
      h('div', { class: 'receipt-row' }, h('span', { class: 'muted', text: 'Product' }), h('span', { class: 'truncate', text: product.name })),
      h('div', { class: 'receipt-row' }, h('span', { class: 'muted', text: 'Producer' }), h('span', { text: product.producer || '—' })),
      h(
        'div',
        { class: 'receipt-row' },
        h('span', { class: 'muted', text: 'Quantity × price' }),
        (receiptQty = h('span', { text: `${initialQuantity} × ${money(listPrice, state.currency)}` })),
      ),
      h('div', { class: 'receipt-row total' }, h('span', { text: 'Total' }), (receiptTotal = h('span', { text: money(initialQuantity * listPrice, state.currency) }))),
    ),
  );

  const modal = openModal({
    title: 'Sell product',
    subtitle: 'Stock is reduced and the sale is saved in the daily register',
    body,
    footer: [
      h('span', { class: 'small muted spacer', text: 'Saved instantly · you can edit or cancel later' }),
      h('button', { class: 'btn', type: 'button', on: { click: () => modal.close() } }, 'Cancel'),
      submitBtn,
    ],
  });

  async function submitSale() {
    hideError();
    const totalQty = readQuantity();
    const unitPrice = readPrice();
    if (!Number.isInteger(totalQty) || totalQty <= 0) return showError('Enter a whole quantity of at least 1.');
    if (totalQty > product.stock) return showError(`Only ${product.stock} in stock.`);
    if (!Number.isFinite(unitPrice) || unitPrice < 0) return showError('Enter a valid selling price.');

    submitBtn.classList.add('is-loading');
    submitBtn.disabled = true;
    try {
      const result = await api.createSale({
        productId: product.id,
        quantity: totalQty,
        unitPrice,
        note: noteInput.value.trim(),
      });
      modal.close('sold');
      const alertInfo = result.alert;
      if (alertInfo?.attempts?.length) {
        const sent = alertInfo.attempts.filter((a) => a.status === 'sent').length;
        const failed = alertInfo.attempts.filter((a) => a.status === 'failed').length;
        if (sent) {
          notifySuccess(`Sale saved. Low-stock alert sent to ${alertInfo.attempts.filter((a) => a.status === 'sent').map((a) => a.to).join(', ')}.`, 'Stock below threshold');
        } else if (failed) {
          notifyError(
            `Sale saved, but the low-stock alert could not be delivered: ${alertInfo.attempts[0].error || 'provider error'}`,
            'Alert not sent',
          );
        }
      }
      notifySuccess(`${totalQty} × ${product.name} sold for ${money(result.sale.total, state.currency)}.`, 'Sale recorded');
      emitDataChanged({ type: 'sale', saleId: result.sale.id });
      if (onComplete) onComplete(result);
    } catch (error) {
      showError(errorText(error));
      submitBtn.classList.remove('is-loading');
      submitBtn.disabled = false;
    }
  }

  setQuantity(initialQuantity);
  priceInput.value = listPrice.toFixed(2);
  updateTotals();
  if (product.stock <= 0) {
    showError('This product is out of stock. Restock it before selling.');
    submitBtn.disabled = true;
  }

  return modal;
}
