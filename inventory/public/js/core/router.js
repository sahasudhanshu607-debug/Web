/**
 * Hash router. Hash routing keeps deep links working on any static host and
 * behind proxies that do not rewrite unknown paths to index.html.
 */

const routes = [];
let currentCleanup = null;
let notFoundHandler = null;
let resolveGuard = null;

export function defineRoutes(list, { notFound } = {}) {
  routes.length = 0;
  routes.push(...list);
  notFoundHandler = notFound || null;
}

/** `guard(fn)` — fn receives (path, params) and may return false to block. */
export function setGuard(fn) {
  resolveGuard = fn;
}

export function parseHash(hash = window.location.hash) {
  const raw = hash.replace(/^#/, '') || '/dashboard';
  const [pathPart, queryPart] = raw.split('?');
  const segments = pathPart.split('/').filter(Boolean);
  return { path: `/${segments.join('/')}`, segments, query: new URLSearchParams(queryPart || '') };
}

function matchRoute(segments) {
  for (const route of routes) {
    const pattern = route.path.split('/').filter(Boolean);
    if (pattern.length !== segments.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < pattern.length; i += 1) {
      const part = pattern[i];
      if (part.startsWith(':')) {
        params[part.slice(1)] = decodeURIComponent(segments[i]);
      } else if (part !== segments[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { route, params };
  }
  return null;
}

export function navigate(path, { replace = false, silent = false } = {}) {
  const target = path.startsWith('#') ? path : `#${path}`;
  if (window.location.hash === target) {
    if (!silent) render();
    return;
  }
  if (replace) {
    window.history.replaceState(null, '', target);
    render();
  } else {
    window.location.hash = target;
  }
}

export function currentRoute() {
  const { path, segments, query } = parseHash();
  return { path, segments, query };
}

let rendering = false;
let renderCounter = 0;

export async function render() {
  if (rendering) return;
  rendering = true;
  try {
    const { path, segments, query } = parseHash();
    if (resolveGuard) {
      const allowed = await resolveGuard(path, segments);
      if (allowed === false) return;
    }

    const match = matchRoute(segments);
    if (currentCleanup) {
      try {
        currentCleanup();
      } catch (error) {
        console.error('[router] cleanup failed', error);
      }
      currentCleanup = null;
    }

    const outlet = document.getElementById('route-view');
    // Mark the render so late async callbacks from an older view can bail out.
    const renderId = ++renderCounter;
    if (outlet) outlet.dataset.renderId = String(renderId);
    if (!outlet) return;
    outlet.replaceChildren();

    if (!match) {
      if (notFoundHandler) notFoundHandler({ outlet, path, query, segments });
      return;
    }
    const ctx = {
      outlet,
      params: match.params,
      query,
      path,
      navigate,
    };
    const result = await match.route.view(ctx);
    if (typeof result === 'function') currentCleanup = result;
    updateActiveNav(path);
  } finally {
    rendering = false;
  }
}

export function initRouter() {
  window.addEventListener('hashchange', () => render());
  return render();
}

export function updateActiveNav(path) {
  const nav = document.getElementById('primary-nav');
  if (!nav) return;
  for (const link of nav.querySelectorAll('a[data-path]')) {
    const linkPath = link.dataset.path;
    const active =
      path === linkPath ||
      (linkPath !== '/dashboard' && path.startsWith(`${linkPath}/`)) ||
      (linkPath === '/products' && /^\/(products|product)\//.test(path));
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
