/** Application shell: responsive sidebar, header, and page mount point. */

import { h, svgIcon, initials } from './dom.js';
import { state, subscribe } from './store.js';
import { api } from './api.js';
import { toast, notifySuccess, notifyError, closeAllModals } from './ui.js';

const NAV = [
  { group: 'Overview', items: [{ path: '/dashboard', label: 'Dashboard', icon: 'dashboard' }] },
  {
    group: 'Inventory',
    items: [
      { path: '/products', label: 'All Products', icon: 'box' },
      { path: '/products/new', label: 'Add New Product', icon: 'plus' },
      { path: '/stock', label: 'Stock Management', icon: 'package' },
      { path: '/stock-history', label: 'Stock History', icon: 'history' },
      { path: '/low-stock', label: 'Low Stock Alerts', icon: 'bell', alertBadge: true },
    ],
  },
  {
    group: 'Sales',
    items: [
      { path: '/sales', label: 'Daily Sales Register', icon: 'ledger' },
      { path: '/reports', label: 'Reports', icon: 'chart' },
    ],
  },
  { group: 'Account', items: [{ path: '/settings', label: 'Settings', icon: 'settings' }] },
];

const TITLES = {
  '/dashboard': ['Dashboard', 'Business at a glance'],
  '/products': ['All Products', 'Search, filter and manage your catalogue'],
  '/products/new': ['Add New Product', 'Create a product with photos'],
  '/product': ['Product', 'Details, stock and selling'],
  '/sales': ['Daily Sales Register', 'Every sale, saved permanently'],
  '/stock': ['Stock Management', 'Restock and correct quantities'],
  '/stock-history': ['Stock History', 'Every stock movement'],
  '/low-stock': ['Low Stock Alerts', 'Automatic notification status'],
  '/reports': ['Reports', 'Performance, valuation and exports'],
  '/settings': ['Settings', 'Shop, alerts, storage and backups'],
};

let shellBuilt = false;
let pageCleanup = null;

export function buildShell() {
  const app = document.getElementById('app');
  app.replaceChildren();
  app.hidden = false;

  const nav = h(
    'nav',
    { class: 'nav', id: 'primary-nav', 'aria-label': 'Primary navigation' },
    NAV.map((group) =>
      h(
        'div',
        null,
        h('div', { class: 'nav-group', text: group.group }),
        group.items.map((item) => {
          const link = h(
            'a',
            { href: `#${item.path}`, 'data-path': item.path, title: item.label },
            svgIcon(item.icon, 18),
            h('span', { text: item.label }),
            item.alertBadge ? h('span', { class: 'nav-badge is-zero', id: 'nav-low-badge', text: '0' }) : null,
          );
          link.addEventListener('click', () => closeSidebar());
          return link;
        }),
      ),
    ),
  );

  const avatar = h('span', { class: 'avatar', text: initials(state.user?.name || state.user?.username || 'A') });
  const sidebar = h(
    'aside',
    { class: 'sidebar', id: 'sidebar', 'aria-label': 'Sidebar' },
    h(
      'a',
      { class: 'brand', href: '#/dashboard', 'aria-label': 'StockRoom dashboard' },
      h('span', { class: 'brand-mark', text: 'SR' }),
      h(
        'span',
        null,
        h('span', { class: 'brand-name', id: 'brand-name', text: 'StockRoom' }),
        h('span', { class: 'brand-sub', text: 'Inventory & Sales' }),
      ),
    ),
    nav,
    h(
      'div',
      { class: 'sidebar-foot' },
      h(
        'div',
        { class: 'user-chip' },
        avatar,
        h(
          'div',
          { style: { 'min-width': '0' } },
          h('div', { class: 'user-chip-name truncate', text: state.user?.name || state.user?.username || 'Admin' }),
          h('div', { class: 'user-chip-sub truncate', text: 'Signed in' }),
        ),
        h(
          'button',
          {
            class: 'icon-btn icon-btn--bare',
            type: 'button',
            title: 'Sign out',
            'aria-label': 'Sign out',
            on: { click: signOut },
          },
          svgIcon('logout', 17),
        ),
      ),
    ),
  );

  const scrim = h('div', { class: 'sidebar-scrim', id: 'sidebar-scrim', on: { click: closeSidebar } });

  const titleEl = h('h1', { id: 'page-title', text: 'Dashboard' });
  const subtitleEl = h('p', { id: 'page-subtitle', text: 'Business at a glance' });

  const topbar = h(
    'header',
    { class: 'topbar' },
    h(
      'button',
      {
        class: 'icon-btn menu-toggle',
        type: 'button',
        'aria-label': 'Open navigation menu',
        'aria-controls': 'sidebar',
        'aria-expanded': 'false',
        on: { click: toggleSidebar },
      },
      svgIcon('menu', 19),
    ),
    h('div', { class: 'topbar-title' }, titleEl, subtitleEl),
    h(
      'div',
      { class: 'topbar-actions' },
      h(
        'a',
        { class: 'icon-btn', href: '#/low-stock', title: 'Low stock alerts', 'aria-label': 'Low stock alerts' },
        svgIcon('bell', 18),
      ),
      h(
        'a',
        {
          class: 'btn btn--primary btn--sm',
          href: '#/products/new',
          style: { height: '38px' },
          title: 'Add a new product',
        },
        svgIcon('plus', 16),
        h('span', { class: 'add-product-label', text: 'Add product' }),
      ),
    ),
  );

  const view = h('div', { class: 'content', id: 'route-view', tabindex: '-1' });

  const main = h('main', { class: 'main', id: 'main-content' }, topbar, view);
  const shell = h(
    'div',
    { class: 'shell' },
    h('a', { class: 'skip-link', href: '#route-view', text: 'Skip to content' }),
    sidebar,
    scrim,
    main,
  );

  app.appendChild(shell);
  shellBuilt = true;

  window.addEventListener('keydown', (event) => {
    if (event.key === '/' && !isTyping(event.target)) {
      const search = document.querySelector('[data-global-search]');
      if (search) {
        event.preventDefault();
        search.focus();
      }
    }
  });

  subscribe((next) => {
    const badge = document.getElementById('nav-low-badge');
    if (badge) {
      const count = next.lowStockCount || 0;
      badge.textContent = String(count);
      badge.classList.toggle('is-zero', count === 0);
    }
    const brand = document.getElementById('brand-name');
    if (brand && next.shopName) brand.textContent = next.shopName;
  });
  updateLowBadge(state.lowStockCount);
}

function isTyping(el) {
  if (!el) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable;
}

export function updateLowBadge(count) {
  const badge = document.getElementById('nav-low-badge');
  if (!badge) return;
  badge.textContent = String(count || 0);
  badge.classList.toggle('is-zero', !count);
  const bell = document.querySelector('.topbar-actions a[href="#/low-stock"]');
  if (bell) bell.setAttribute('aria-label', count ? `Low stock alerts (${count} products low)` : 'Low stock alerts');
}

export function setPageTitle(path) {
  const key = path.startsWith('/product/') ? '/product' : path;
  const [title, subtitle] = TITLES[key] || ['StockRoom', ''];
  const titleEl = document.getElementById('page-title');
  const subtitleEl = document.getElementById('page-subtitle');
  if (titleEl) titleEl.textContent = title;
  if (subtitleEl) {
    subtitleEl.textContent = subtitle;
    subtitleEl.hidden = !subtitle;
  }
  document.title = `${title} · StockRoom`;
}

export function setPageChrome({ title, subtitle }) {
  const titleEl = document.getElementById('page-title');
  const subtitleEl = document.getElementById('page-subtitle');
  if (title && titleEl) titleEl.textContent = title;
  if (subtitle !== undefined && subtitleEl) {
    subtitleEl.textContent = subtitle;
    subtitleEl.hidden = !subtitle;
  }
  if (title) document.title = `${title} · StockRoom`;
}

export function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const scrim = document.getElementById('sidebar-scrim');
  const toggle = document.querySelector('.menu-toggle');
  const open = !sidebar.classList.contains('is-open');
  sidebar.classList.toggle('is-open', open);
  scrim.classList.toggle('is-open', open);
  document.body.style.overflow = open ? 'hidden' : '';
  if (toggle) toggle.setAttribute('aria-expanded', String(open));
}

export function closeSidebar() {
  const sidebar = document.getElementById('sidebar');
  const scrim = document.getElementById('sidebar-scrim');
  if (!sidebar) return;
  sidebar.classList.remove('is-open');
  scrim?.classList.remove('is-open');
  document.body.style.overflow = '';
  document.querySelector('.menu-toggle')?.setAttribute('aria-expanded', 'false');
}

export function setPageCleanup(fn) {
  pageCleanup = fn;
}

export async function signOut() {
  try {
    await api.logout();
  } catch {
    /* the cookie is cleared server-side even if this fails */
  }
  closeAllModals();
  window.location.hash = '';
  window.location.reload();
}

export function isShellBuilt() {
  return shellBuilt;
}
