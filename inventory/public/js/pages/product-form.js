/** Add / edit product — photos, pricing, stock and alert threshold. */

import { h, svgIcon, money, num, dateLabel } from '../core/dom.js';
import { api } from '../core/api.js';
import { state, emitDataChanged } from '../core/store.js';
import { setPageChrome } from '../core/layout.js';
import {
  emptyState,
  errorText,
  notifyError,
  notifySuccess,
  pageHeader,
  confirmDialog,
  openModal,
} from '../core/ui.js';

const MAX_PHOTOS = 8;
const MAX_DIMENSION = 1600;
const TARGET_QUALITY = 0.86;

export async function productFormView({ outlet, params, navigate }) {
  const isEdit = Boolean(params.id);
  const productId = isEdit ? Number(params.id) : null;
  let product = null;

  if (isEdit) {
    try {
      product = await api.product(productId);
    } catch (error) {
      outlet.replaceChildren(
        h(
          'div',
          { class: 'page' },
          emptyState({
            icon: 'alert',
            title: 'Product not found',
            message: errorText(error),
            action: h('a', { class: 'btn btn--primary', href: '#/products' }, 'Back to products'),
          }),
        ),
      );
      return;
    }
  }

  setPageChrome({
    title: isEdit ? `Edit ${product.name}` : 'Add New Product',
    subtitle: isEdit ? 'Update details, pricing and photos' : 'Photos, producer, pricing and opening stock',
  });

  let defaultMin = state.settings?.shop?.default_min_stock ?? 12;
  const defaults = {
    name: '',
    producer: '',
    purchasePrice: '',
    sellingPrice: '',
    stock: isEdit ? String(product.stock) : '0',
    minStock: String(isEdit ? product.minStock : defaultMin),
    description: '',
    ...(product
      ? {
          name: product.name,
          producer: product.producer,
          purchasePrice: String(product.purchasePrice),
          sellingPrice: String(product.sellingPrice),
          description: product.description,
        }
      : {}),
  };

  /** Existing photos kept (edit), removable ids, and new files pending upload. */
  const existingPhotos = product ? [...product.photos] : [];
  const removedPhotoIds = new Set();
  let newFiles = [];

  /* ------------------------------- controls ------------------------------- */
  const nameInput = textInput('name', 'Product name *', defaults.name, {
    placeholder: 'e.g. India Gate Basmati Rice 5 kg',
    required: true,
    autofocus: true,
  });
  const producerInput = textInput('producer', 'Producer / manufacturer', defaults.producer, {
    placeholder: 'e.g. India Gate',
    hint: 'Manually editable — type any brand or supplier name.',
  });
  const purchaseInput = moneyInput('purchasePrice', 'Purchase price *', defaults.purchasePrice, 'Cost per piece');
  const sellingInput = moneyInput('sellingPrice', 'Selling price *', defaults.sellingPrice, 'Price per piece when selling');
  const stockInput = textInput('stock', isEdit ? 'Current stock' : 'Opening stock', defaults.stock, {
    inputmode: 'numeric',
    type: 'number',
    min: 0,
    hint: isEdit ? 'Changing this writes a stock correction to history' : 'Pieces available right now',
  });
  const minStockInput = textInput('minStock', 'Minimum stock alert', defaults.minStock, {
    inputmode: 'numeric',
    type: 'number',
    min: 0,
    hint: 'Low-stock alert fires below this quantity (default 12).',
  });
  const descriptionInput = h('textarea', {
    class: 'textarea',
    id: 'field-description',
    name: 'description',
    placeholder: 'Pack size, ingredients, supplier notes, rack location…',
    value: defaults.description,
  });

  const skuValue = h('span', { class: 'mono', text: product?.sku || 'Generating…' });
  const addedValue = h('span', { text: isEdit ? dateLabel(product.addedAt) : dateLabel(new Date()) });

  if (!isEdit) {
    api
      .skuSuggestion()
      .then((result) => {
        skuValue.textContent = result.sku;
      })
      .catch(() => {
        skuValue.textContent = 'Auto-generated';
      });
  }

  /* -------------------------------- photos -------------------------------- */
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/jpeg,image/png,image/webp,image/gif,image/avif',
    multiple: true,
    hidden: true,
    'aria-label': 'Upload product photos',
  });

  const strip = h('div', { class: 'photo-strip' });
  const photoInfo = h('p', { class: 'hint' });
  const dropzone = h(
    'div',
    {
      class: 'dropzone',
      role: 'button',
      tabindex: '0',
      'aria-label': 'Add product photos',
      on: {
        click: () => fileInput.click(),
        keydown: (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            fileInput.click();
          }
        },
        dragover: (event) => {
          event.preventDefault();
          dropzone.classList.add('is-drag');
        },
        dragleave: () => dropzone.classList.remove('is-drag'),
        drop: (event) => {
          event.preventDefault();
          dropzone.classList.remove('is-drag');
          addFiles([...event.dataTransfer.files]);
        },
      },
    },
    svgIcon('camera', 24),
    h('div', null, h('strong', { text: 'Click to upload' }), ' or drag photos here'),
    h('span', { class: 'hint', text: `JPG, PNG or WEBP · up to ${MAX_PHOTOS} photos · resized automatically` }),
  );

  fileInput.addEventListener('change', () => {
    addFiles([...fileInput.files]);
    fileInput.value = '';
  });

  function addFiles(files) {
    const images = files.filter((file) => file.type.startsWith('image/'));
    if (images.length !== files.length) notifyError('Only image files can be added as product photos.', 'Skipped files');
    const room = MAX_PHOTOS - (existingPhotos.filter((p) => !removedPhotoIds.has(p.id)).length + newFiles.length);
    if (room <= 0) {
      notifyError(`A product can have at most ${MAX_PHOTOS} photos.`, 'Limit reached');
      return;
    }
    if (images.length > room) notifyError(`Only ${room} more photo${room === 1 ? '' : 's'} can be added.`, 'Trimmed selection');
    newFiles = newFiles.concat(images.slice(0, room));
    paintPhotos();
  }

  function paintPhotos() {
    const tiles = [];
    for (const photo of existingPhotos) {
      if (removedPhotoIds.has(photo.id)) continue;
      const isPrimary = existingPhotos.find((p) => !removedPhotoIds.has(p.id))?.id === photo.id;
      tiles.push(
        h(
          'div',
          { class: 'photo-tile' },
          h('img', { src: photo.url, alt: 'Saved product photo' }),
          isPrimary ? h('span', { class: 'primary-tag', text: 'MAIN' }) : null,
          h(
            'button',
            {
              class: 'remove',
              type: 'button',
              'aria-label': 'Remove this photo',
              on: {
                click: () => {
                  removedPhotoIds.add(photo.id);
                  paintPhotos();
                },
              },
            },
            '×',
          ),
        ),
      );
    }
    for (const [index, file] of newFiles.entries()) {
      const tile = h('div', { class: 'photo-tile is-new' }, h('img', { alt: 'New photo preview' }), h(
        'button',
        {
          class: 'remove',
          type: 'button',
          'aria-label': 'Remove this new photo',
          on: {
            click: () => {
              newFiles = newFiles.filter((_, i) => i !== index);
              paintPhotos();
            },
          },
        },
        '×',
      ), h('span', { class: 'primary-tag', text: 'NEW' }));
      const reader = new FileReader();
      reader.onload = () => {
        tile.querySelector('img').src = String(reader.result);
      };
      reader.readAsDataURL(file);
      tiles.push(tile);
    }
    if (!tiles.length) {
      strip.replaceChildren(
        h('p', { class: 'small muted', text: 'No photos yet. Add at least one photo so sales and alerts can show the product image.' }),
      );
    } else {
      strip.replaceChildren(...tiles);
    }
    const kept = existingPhotos.filter((p) => !removedPhotoIds.has(p.id)).length;
    photoInfo.textContent = `${kept + newFiles.length} of ${MAX_PHOTOS} photos · ${
      isEdit ? 'changes are saved when you press Save changes' : 'the first photo becomes the main photo'
    }`;
  }

  paintPhotos();

  /* ----------------------------- selling preview -------------------------- */
  const marginPreview = h('span', { class: 'small muted' });
  function updateMargin() {
    const purchase = Number(purchaseInput.input.value) || 0;
    const selling = Number(sellingInput.input.value) || 0;
    const diff = selling - purchase;
    if (!purchase && !selling) {
      marginPreview.textContent = 'Enter prices to see the margin.';
      marginPreview.style.color = '';
      return;
    }
    const pct = purchase > 0 ? (diff / purchase) * 100 : null;
    marginPreview.textContent = `Margin per piece: ${money(diff, state.currency)}${pct === null ? '' : ` · ${pct.toFixed(1)}%`}`;
    marginPreview.style.color = diff < 0 ? 'var(--red-700)' : 'var(--green-700)';
  }
  purchaseInput.input.addEventListener('input', updateMargin);
  sellingInput.input.addEventListener('input', updateMargin);
  updateMargin();

  /* --------------------------------- errors ------------------------------- */
  const errorBox = h('div', { class: 'form-error', hidden: true, role: 'alert' });

  function showErrors(messages) {
    errorBox.replaceChildren(
      svgIcon('alert', 16),
      h('div', null, ...(Array.isArray(messages) ? messages : [messages]).map((m) => h('div', { text: m }))),
    );
    errorBox.hidden = false;
    errorBox.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /* -------------------------------- submit -------------------------------- */
  const submitBtn = h(
    'button',
    { class: 'btn btn--primary btn--lg', type: 'submit' },
    svgIcon('save', 17),
    isEdit ? 'Save changes' : 'Add product',
  );

  const form = h(
    'form',
    { class: 'card', novalidate: true },
    errorBox,
    h(
      'div',
      { class: 'form-section' },
      h('h4', { text: 'Photos' }),
      h('p', { text: 'Upload one or more photos. The first photo is used on cards, sales and alert messages.' }),
      dropzone,
      fileInput,
      strip,
      photoInfo,
    ),
    h(
      'div',
      { class: 'form-section' },
      h('h4', { text: 'Product details' }),
      h(
        'div',
        { class: 'form-grid form-grid--2' },
        h('div', { class: 'field field--full' }, nameInput.wrap),
        producerInput.wrap,
        h(
          'div',
          { class: 'field' },
          h('label', null, 'Product ID / SKU'),
          h('div', { class: 'input', style: { display: 'flex', 'align-items': 'center', background: 'var(--surface-2)', color: 'var(--muted)' } }, skuValue),
          h('span', { class: 'hint', text: 'Generated automatically and never reused.' }),
        ),
        h('div', { class: 'field field--full' }, h('label', { for: 'field-description', text: 'Description' }), descriptionInput),
      ),
    ),
    h(
      'div',
      { class: 'form-section' },
      h('h4', { text: 'Pricing' }),
      h(
        'div',
        { class: 'form-grid form-grid--2' },
        purchaseInput.wrap,
        sellingInput.wrap,
        h('div', { class: 'field field--full' }, marginPreview),
      ),
    ),
    h(
      'div',
      { class: 'form-section' },
      h('h4', { text: 'Stock' }),
      h(
        'div',
        { class: 'form-grid form-grid--2' },
        stockInput.wrap,
        minStockInput.wrap,
        h(
          'div',
          { class: 'field field--full' },
          h(
            'div',
            { class: 'notice notice--info' },
            svgIcon('info', 16),
            h(
              'div',
              null,
              'When stock drops below the minimum, an SMS/WhatsApp alert is sent to the number in Settings → Alerts. Entering opening stock here also writes the first stock-history entry.',
            ),
          ),
        ),
      ),
    ),
    h(
      'div',
      { class: 'form-section' },
      h(
        'div',
        { class: 'form-actions' },
        submitBtn,
        h('a', { class: 'btn', href: isEdit ? `#/product/${product.id}` : '#/products' }, 'Cancel'),
        isEdit
          ? h(
              'button',
              {
                class: 'btn btn--danger-ghost',
                type: 'button',
                style: { 'margin-left': 'auto' },
                on: { click: removeProduct },
              },
              svgIcon('trash', 16),
              'Remove product',
            )
          : null,
      ),
      h(
        'p',
        { class: 'form-note', style: { 'margin-top': '10px' } },
        `Added date: ${isEdit ? dateLabel(product.addedAt) : dateLabel(new Date())} · records are stored permanently in the shop database.`,
      ),
    ),
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const errors = [];
    if (!nameInput.input.value.trim()) errors.push('Product name is required.');
    const purchase = Number(purchaseInput.input.value);
    const selling = Number(sellingInput.input.value);
    if (!Number.isFinite(purchase) || purchase < 0) errors.push('Enter a valid purchase price.');
    if (!Number.isFinite(selling) || selling < 0) errors.push('Enter a valid selling price.');
    const stock = Number(stockInput.input.value);
    if (!Number.isInteger(stock) || stock < 0) errors.push('Stock must be a whole number of 0 or more.');
    const minStock = Number(minStockInput.input.value);
    if (!Number.isInteger(minStock) || minStock < 0) errors.push('Minimum stock must be a whole number of 0 or more.');
    if (!isEdit && existingPhotos.length === 0 && newFiles.length === 0) {
      // Photos are strongly recommended but the API accepts products without them.
    }
    if (errors.length) return showErrors(errors);

    submitBtn.classList.add('is-loading');
    submitBtn.disabled = true;
    errorBox.hidden = true;

    try {
      const formData = new FormData();
      formData.set('name', nameInput.input.value.trim());
      formData.set('producer', producerInput.input.value.trim());
      formData.set('purchasePrice', String(purchase));
      formData.set('sellingPrice', String(selling));
      formData.set('minStock', String(minStock));
      formData.set('description', descriptionInput.value.trim());
      if (isEdit) {
        formData.set('stock', String(stock));
        formData.set('stockNote', 'Stock corrected in edit form');
        if (removedPhotoIds.size) formData.set('removePhotoIds', JSON.stringify([...removedPhotoIds]));
      } else {
        formData.set('stock', String(stock));
      }

      const prepared = await preparePhotos(newFiles);
      for (const file of prepared) formData.append('photos', file, file.name);

      const saved = isEdit ? await api.updateProduct(product.id, formData) : await api.createProduct(formData);
      emitDataChanged({ type: isEdit ? 'product-updated' : 'product-created', id: saved.id });
      notifySuccess(isEdit ? 'Product updated.' : `“${saved.name}” added with ${saved.photos.length} photo${saved.photos.length === 1 ? '' : 's'}.`, isEdit ? 'Saved' : 'Product created');
      window.location.hash = `#/product/${saved.id}`;
    } catch (error) {
      showErrors(errorText(error));
      submitBtn.classList.remove('is-loading');
      submitBtn.disabled = false;
    }
  });

  async function removeProduct() {
    const ok = await confirmDialog({
      title: `Remove “${product.name}”?`,
      message: 'This permanently removes the product and its photos. Past sales and stock history remain in your records.',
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
      notifyError(errorText(error), 'Could not remove product');
    }
  }

  const page = h(
    'div',
    { class: 'page' },
    pageHeader({
      title: isEdit ? 'Edit product' : 'Add new product',
      subtitle: isEdit
        ? 'Update photos, producer, pricing or stock. Every change is saved to the database.'
        : 'Fill in the details below. Only the product name is mandatory — everything else can be edited later.',
      actions: [h('a', { class: 'btn', href: '#/products' }, svgIcon('arrowLeft', 16), 'All products')],
    }),
    form,
  );

  outlet.replaceChildren(page);
  nameInput.input.focus({ preventScroll: true });
  return null;
}

/* ------------------------------- helpers ---------------------------------- */

function textInput(name, label, value, options = {}) {
  const id = `field-${name}`;
  const input = h('input', {
    class: 'input',
    id,
    name,
    type: options.type || 'text',
    inputmode: options.inputmode || null,
    min: options.min ?? null,
    value,
    placeholder: options.placeholder || '',
    required: Boolean(options.required),
    autocomplete: 'off',
  });
  const wrap = h(
    'div',
    { class: 'field' },
    h('label', { for: id }, label),
    input,
    options.hint ? h('span', { class: 'hint', text: options.hint }) : null,
  );
  if (options.autofocus) input.setAttribute('autofocus', '');
  return { wrap, input };
}

function moneyInput(name, label, value, hint) {
  const id = `field-${name}`;
  const input = h('input', {
    class: 'input',
    id,
    name,
    type: 'text',
    inputmode: 'decimal',
    value,
    placeholder: '0.00',
    autocomplete: 'off',
  });
  input.addEventListener('input', () => {
    input.value = input.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
  });
  const wrap = h(
    'div',
    { class: 'field' },
    h('label', { for: id }, label),
    h('div', { class: 'input-group' }, input, h('span', { class: 'addon', text: '₹' })),
    hint ? h('span', { class: 'hint', text: hint }) : null,
  );
  return { wrap, input };
}

/**
 * Downscales photos in the browser before upload: keeps uploads fast, keeps
 * storage small, and preserves quality for phone cameras (4000 px → 1600 px).
 */
async function preparePhotos(files) {
  const prepared = [];
  for (const file of files) {
    try {
      const resized = await downscale(file);
      prepared.push(resized);
    } catch {
      prepared.push(file); // fall back to the original bytes
    }
  }
  return prepared;
}

function downscale(file) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return reject(new Error('unsupported'));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width, img.height));
      if (scale === 1 && file.size < 900 * 1024) return resolve(file);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          if (!blob) return resolve(file);
          const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
          resolve(new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() }));
        },
        'image/jpeg',
        TARGET_QUALITY,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('decode-failed'));
    };
    img.src = url;
  });
}
