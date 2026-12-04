/** Shared UI: toasts, modals, confirm dialogs, empty states, skeleton loaders. */

import { h, svgIcon } from './dom.js';

/* ---------------------------------- toasts -------------------------------- */

let toastCounter = 0;

export function toast(message, { type = 'info', title = '', timeout = 4600 } = {}) {
  const root = document.getElementById('toast-root');
  if (!root) return () => {};
  const id = `toast-${++toastCounter}`;
  const iconName = { success: 'check', error: 'alert', warn: 'alert', info: 'info' }[type] || 'info';
  const node = h(
    'div',
    { class: `toast toast--${type}`, id, role: type === 'error' ? 'alert' : 'status' },
    svgIcon(iconName, 18),
    h(
      'div',
      { class: 'toast-body' },
      title ? h('div', { class: 'toast-title', text: title }) : null,
      h('div', { class: 'toast-text', text: message }),
    ),
    h(
      'button',
      {
        class: 'toast-close',
        type: 'button',
        'aria-label': 'Dismiss notification',
        on: { click: () => dismiss() },
      },
      svgIcon('close', 15),
    ),
  );
  const dismiss = () => {
    node.style.opacity = '0';
    node.style.transform = 'translateY(6px)';
    node.style.transition = 'opacity .18s, transform .18s';
    setTimeout(() => node.remove(), 190);
  };
  root.appendChild(node);
  if (timeout) setTimeout(dismiss, timeout);
  return dismiss;
}

export const notifySuccess = (message, title = '') => toast(message, { type: 'success', title });
export const notifyError = (message, title = '') => toast(message, { type: 'error', title, timeout: 7000 });
export const notifyInfo = (message, title = '') => toast(message, { type: 'info', title });

/* ---------------------------------- modals -------------------------------- */

const openModals = [];

export function openModal({
  title,
  subtitle = '',
  body,
  footer,
  size = 'default',
  onClose = null,
  closeOnBackdrop = true,
  labelledBy = 'modal-title',
}) {
  const root = document.getElementById('modal-root');
  const previousFocus = document.activeElement;

  const close = (reason = 'close') => {
    if (!backdrop.isConnected) return;
    backdrop.remove();
    document.removeEventListener('keydown', onKeyDown);
    document.body.style.removeProperty('overflow');
    const index = openModals.indexOf(close);
    if (index >= 0) openModals.splice(index, 1);
    if (previousFocus && previousFocus.focus) previousFocus.focus({ preventScroll: true });
    if (onClose) onClose(reason);
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape' && openModals[openModals.length - 1] === close) {
      event.stopPropagation();
      close('escape');
    }
  };

  const dialog = h(
    'div',
    {
      class: `modal${size === 'wide' ? ' modal--wide' : ''}${size === 'sheet' ? ' modal--sheet' : ''}`,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': labelledBy,
    },
    h(
      'div',
      { class: 'modal-head' },
      h(
        'div',
        { class: 'modal-head-main' },
        h('h3', { id: labelledBy, text: title }),
        subtitle ? h('p', { text: subtitle }) : null,
      ),
      h(
        'button',
        {
          class: 'icon-btn icon-btn--bare',
          type: 'button',
          'aria-label': 'Close dialog',
          on: { click: () => close('button') },
        },
        svgIcon('close', 18),
      ),
    ),
    h('div', { class: 'modal-body' }, body),
    footer ? h('div', { class: 'modal-foot' }, footer) : null,
  );

  const backdrop = h(
    'div',
    {
      class: 'modal-backdrop',
      on: {
        mousedown: (event) => {
          if (event.target === backdrop && closeOnBackdrop) close('backdrop');
        },
      },
    },
    dialog,
  );

  root.appendChild(backdrop);
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', onKeyDown);
  openModals.push(close);

  // Focus first sensible control on the next frame (falls back to a timer in
  // non-browser environments without requestAnimationFrame).
  const nextFrame = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb) => setTimeout(cb, 0);
  nextFrame(() => {
    const focusTarget =
      dialog.querySelector('[autofocus]') ||
      dialog.querySelector('input:not([type=hidden]), select, textarea, button.btn--primary') ||
      dialog.querySelector('button');
    focusTarget?.focus({ preventScroll: true });
  });

  return { close, dialog, backdrop };
}

export function closeAllModals() {
  while (openModals.length) openModals[openModals.length - 1]('reset');
}

/**
 * Confirmation dialog. Resolves to true only when the destructive action is
 * confirmed — the confirm button starts disabled when `requireText` is set.
 */
export function confirmDialog({
  title = 'Are you sure?',
  message = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  requireText = null,
  details = null,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value, modal) => {
      if (settled) return;
      settled = true;
      modal.close(value ? 'confirmed' : 'cancelled');
      resolve(value);
    };

    const input = requireText
      ? h('input', {
          class: 'input',
          placeholder: requireText.placeholder || requireText,
          autocomplete: 'off',
          'aria-label': requireText.placeholder || 'Type to confirm',
          on: {
            input: (event) => {
              const matches = event.target.value.trim().toLowerCase() === String(requireText.value || requireText).trim().toLowerCase();
              confirmBtn.disabled = !matches;
            },
          },
        })
      : null;

    const confirmBtn = h(
      'button',
      {
        class: `btn ${tone === 'danger' ? 'btn--danger' : 'btn--primary'}`,
        type: 'button',
        disabled: Boolean(requireText),
        on: { click: () => finish(true, modal) },
      },
      svgIcon(tone === 'danger' ? 'trash' : 'check', 16),
      confirmLabel,
    );

    const body = h(
      'div',
      { class: 'stack' },
      message ? h('p', { class: 'muted', style: { 'font-size': '13.5px' }, text: message }) : null,
      details,
      requireText
        ? h(
            'div',
            { class: 'field' },
            h('label', { for: 'confirm-text' }, requireText.label || `Type "${requireText.value || requireText}" to confirm`),
            input,
          )
        : null,
    );

    const modal = openModal({
      title,
      body,
      footer: [
        h(
          'button',
          { class: 'btn', type: 'button', on: { click: () => finish(false, modal) } },
          cancelLabel,
        ),
        confirmBtn,
      ],
      closeOnBackdrop: true,
      onClose: () => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      },
    });
    if (input) input.id = 'confirm-text';
  });
}

/* ------------------------------ empty / loaders --------------------------- */

export function emptyState({ icon = 'box', title, message, action = null }) {
  return h(
    'div',
    { class: 'empty' },
    h('div', { class: 'empty-icon' }, svgIcon(icon, 24)),
    h('h3', { text: title }),
    message ? h('p', { text: message }) : null,
    action,
  );
}

export function skeletonCards(count = 6) {
  return h(
    'div',
    { class: 'product-grid', 'aria-hidden': 'true' },
    Array.from({ length: count }, () => h('div', { class: 'skeleton skeleton-card' })),
  );
}

export function skeletonLines(rows = 4) {
  return h(
    'div',
    { class: 'card-body', 'aria-hidden': 'true' },
    Array.from({ length: rows }, (_, i) =>
      h('div', {
        class: 'skeleton skeleton-line',
        style: { width: `${100 - (i % 3) * 14}%` },
      }),
    ),
  );
}

export function loadingBlock(label = 'Loading…') {
  return h('div', { class: 'empty', role: 'status' }, h('div', { class: 'skeleton', style: { width: '52px', height: '52px', 'border-radius': '15px' } }), h('p', { class: 'small muted', text: label }));
}

/** Attaches a temporary loading state to a button while `task` runs. */
export async function withButtonState(button, task, label = null) {
  if (!button) return task();
  const original = button.innerHTML;
  button.classList.add('is-loading');
  button.disabled = true;
  if (label) button.textContent = label;
  try {
    return await task();
  } finally {
    button.classList.remove('is-loading');
    button.disabled = false;
    button.innerHTML = original;
  }
}

/* -------------------------------- misc bits ------------------------------ */

export function errorText(error) {
  if (!error) return 'Something went wrong.';
  if (error.details && typeof error.details === 'object') {
    const extra = Object.entries(error.details)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ');
    if (extra) return `${error.message} (${extra})`;
  }
  return error.message || String(error);
}

export function pageHeader({ title, subtitle, actions = null }) {
  // Accepts a single node, an array of nodes, or an already-built .page-actions
  // wrapper (which is used as-is so callers can query their own buttons).
  let actionsNode = null;
  if (actions instanceof Node) {
    actionsNode = actions.classList?.contains('page-actions') ? actions : h('div', { class: 'page-actions' }, actions);
  } else if (Array.isArray(actions) && actions.some(Boolean)) {
    actionsNode = h('div', { class: 'page-actions' }, actions);
  }
  return h(
    'div',
    { class: 'page-head' },
    h('div', null, h('h2', { text: title }), subtitle ? h('p', { text: subtitle }) : null),
    actionsNode,
  );
}

export function statTile({ label, value, foot, icon = 'box', tone = '', small = null, extra = null }) {
  return h(
    'div',
    { class: `stat${tone ? ` stat--${tone}` : ''}` },
    h('div', { class: 'stat-top' }, h('span', { class: 'stat-icon' }, svgIcon(icon, 16)), h('span', { text: label })),
    h('div', { class: 'stat-value', title: typeof value === 'string' ? value : '' }, value, small ? h('small', { text: small }) : null),
    foot ? h('div', { class: 'stat-foot' }, foot) : null,
    extra,
  );
}

export function productThumb(product, size = 36) {
  if (product?.photo) {
    return h('img', {
      src: product.photo,
      alt: '',
      width: size,
      height: size,
      loading: 'lazy',
      style: { width: `${size}px`, height: `${size}px` },
    });
  }
  return h(
    'span',
    { class: 'thumb', style: { display: 'grid', 'place-items': 'center', width: `${size}px`, height: `${size}px` } },
    svgIcon('image', Math.round(size * 0.45)),
  );
}
