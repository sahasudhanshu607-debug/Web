import { api, setUnauthorizedHandler } from './core/api.js';
import { state, setState, onDataChanged } from './core/store.js';
import { defineRoutes, setGuard, initRouter, render } from './core/router.js';
import { buildShell, setPageTitle, closeSidebar, updateLowBadge } from './core/layout.js';
import { renderAuth } from './views/auth.js';
import { notifyError } from './core/ui.js';

import { dashboardView } from './pages/dashboard.js';
import { productsView } from './pages/products.js';
import { productFormView } from './pages/product-form.js';
import { productDetailView } from './pages/product-detail.js';
import { salesView } from './pages/sales.js';
import { stockView } from './pages/stock.js';
import { stockHistoryView } from './pages/stock-history.js';
import { lowStockView } from './pages/low-stock.js';
import { reportsView } from './pages/reports.js';
import { settingsView } from './pages/settings.js';
import { notFoundView } from './pages/not-found.js';

const ROUTES = [
  { path: '/dashboard', view: dashboardView },
  { path: '/products', view: productsView },
  { path: '/products/new', view: productFormView },
  { path: '/products/:id/edit', view: productFormView },
  { path: '/product/:id', view: productDetailView },
  { path: '/sales', view: salesView },
  { path: '/stock', view: stockView },
  { path: '/stock-history', view: stockHistoryView },
  { path: '/low-stock', view: lowStockView },
  { path: '/reports', view: reportsView },
  { path: '/settings', view: settingsView },
];

let booted = false;
let sessionExpired = false;

async function bootstrap() {
  const boot = document.getElementById('boot');
  let me = null;
  try {
    me = await api.me();
  } catch (error) {
    boot.hidden = true;
    document.getElementById('app').hidden = false;
    document.getElementById('app').replaceChildren(
      document.createTextNode(`StockRoom could not reach its server (${error.message}). Reload the page to retry.`),
    );
    return;
  }

  if (!me?.user) {
    if (boot) boot.hidden = true;
    renderAuth({ hasUsers: Boolean(me?.hasUsers) });
    return;
  }

  setState({ user: me.user });
  await refreshShellData();

  buildShell();
  setPageTitle('/dashboard');
  if (boot) boot.hidden = true;

  setUnauthorizedHandler(() => {
    if (sessionExpired) return;
    sessionExpired = true;
    notifyError('Your session expired. Please sign in again.', 'Signed out');
    setTimeout(() => window.location.reload(), 1400);
  });

  defineRoutes(ROUTES, { notFound: notFoundView });
  setGuard(async (path) => {
    closeSidebar();
    setPageTitle(path);
    return true;
  });

  window.addEventListener('hashchange', () => setPageTitle(window.location.hash.replace(/^#/, '').split('?')[0] || '/dashboard'));

  if (!window.location.hash) {
    window.location.hash = '#/dashboard';
  }
  await initRouter();

  onDataChanged(async () => {
    try {
      const data = await api.dashboard();
      setState({ lowStockCount: data.stats.lowStock });
      updateLowBadge(data.stats.lowStock);
    } catch {
      /* non-critical */
    }
  });

  booted = true;
  window.__stockroom = { state, render };
}

async function refreshShellData() {
  try {
    const [settings, dash] = await Promise.all([api.settings(), api.dashboard()]);
    setState({
      settings,
      currency: settings.shop?.currency || 'INR',
      shopName: settings.shop?.name || 'StockRoom',
      shopTimezone: settings.shop?.timezone || 'Asia/Kolkata',
      lowStockCount: dash.stats.lowStock,
      summary: dash.stats,
    });
    document.title = `${settings.shop?.name || 'StockRoom'} · Inventory`;
  } catch (error) {
    console.warn('[boot] could not load shop settings', error.message);
  }
}

window.addEventListener('error', (event) => {
  if (!booted) return;
  console.error('[app]', event.error);
});

window.addEventListener('online', () => setState({ online: true }));
window.addEventListener('offline', () => setState({ online: false }));

bootstrap().catch((error) => {
  console.error('[app] fatal', error);
  const boot = document.getElementById('boot');
  if (boot) {
    boot.hidden = false;
    boot.replaceChildren(
      Object.assign(document.createElement('p'), {
        textContent: 'StockRoom failed to start. Check the server log and reload.',
      }),
    );
  }
});
