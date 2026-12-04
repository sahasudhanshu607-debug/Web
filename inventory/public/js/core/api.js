/** Thin fetch wrapper: JSON in, JSON out, with readable errors and auth events. */

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', details = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

async function request(path, { method = 'GET', body, isForm = false, signal } = {}) {
  const options = { method, headers: {}, credentials: 'same-origin', signal };
  if (body !== undefined) {
    if (isForm) {
      options.body = body;
    } else {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
  }
  let response;
  try {
    response = await fetch(`/api${path}`, options);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError('Network unreachable. Check your connection and try again.', { code: 'network' });
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text.slice(0, 300) };
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/login') && !path.startsWith('/auth/register')) {
      onUnauthorized();
    }
    throw new ApiError(data?.error || `Request failed (${response.status})`, {
      status: response.status,
      code: data?.code || '',
      details: data?.details || null,
    });
  }
  return data;
}

const qs = (params = {}) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const str = search.toString();
  return str ? `?${str}` : '';
};

export const api = {
  get: (path, params) => request(`${path}${qs(params)}`),
  post: (path, body) => request(path, { method: 'POST', body }),
  patch: (path, body) => request(path, { method: 'PATCH', body }),
  del: (path, body) => request(path, { method: 'DELETE', body }),
  form: (path, formData, method = 'POST') => request(path, { method, body: formData, isForm: true }),

  /* auth */
  me: () => request('/auth/me'),
  login: (username, password) => request('/auth/login', { method: 'POST', body: { username, password } }),
  register: (payload) => request('/auth/register', { method: 'POST', body: payload }),
  logout: () => request('/auth/logout', { method: 'POST' }),

  /* dashboard */
  dashboard: () => request('/dashboard'),

  /* products */
  products: (params) => request(`/products${qs(params)}`),
  product: (id) => request(`/products/${id}`),
  productHistory: (id, params) => request(`/products/${id}/history${qs(params)}`),
  createProduct: (formData) => request('/products', { method: 'POST', body: formData, isForm: true }),
  updateProduct: (id, formData) => request(`/products/${id}`, { method: 'PATCH', body: formData, isForm: true }),
  deleteProduct: (id, confirmName) => request(`/products/${id}`, { method: 'DELETE', body: { confirmName } }),
  addStock: (id, payload) => request(`/products/${id}/stock`, { method: 'POST', body: payload }),
  setThreshold: (id, minStock) => request(`/products/${id}/threshold`, { method: 'PATCH', body: { minStock } }),
  uploadPhotos: (id, formData) => request(`/products/${id}/photos`, { method: 'POST', body: formData, isForm: true }),
  setPrimaryPhoto: (id, photoId) => request(`/products/${id}/photos/${photoId}/primary`, { method: 'PATCH' }),
  removePhoto: (id, photoId) => request(`/products/${id}/photos/${photoId}`, { method: 'DELETE' }),
  skuSuggestion: () => request('/products/meta/sku-suggestion'),

  /* sales */
  sales: (params) => request(`/sales${qs(params)}`),
  salesSummary: (params) => request(`/sales/summary${qs(params)}`),
  register: (params) => request(`/sales/register${qs(params)}`),
  sale: (id) => request(`/sales/${id}`),
  createSale: (payload) => request('/sales', { method: 'POST', body: payload }),
  updateSale: (id, payload) => request(`/sales/${id}`, { method: 'PATCH', body: payload }),
  cancelSale: (id, reason) => request(`/sales/${id}/cancel`, { method: 'POST', body: { reason } }),
  restoreSale: (id) => request(`/sales/${id}/restore`, { method: 'POST' }),

  /* stock */
  stockOverview: (params) => request(`/stock${qs(params)}`),
  stockHistory: (params) => request(`/stock/history${qs(params)}`),
  stockHistorySummary: (params) => request(`/stock/history/summary${qs(params)}`),
  bulkRestock: (lines) => request('/stock/bulk', { method: 'POST', body: { lines } }),

  /* alerts */
  alerts: (params) => request(`/alerts${qs(params)}`),
  testAlert: (payload) => request('/alerts/test', { method: 'POST', body: payload }),
  resendAlert: (productId, channel) => request(`/alerts/${productId}/send`, { method: 'POST', body: { channel } }),
  recheckAlerts: () => request('/alerts/recheck', { method: 'POST' }),

  /* reports */
  report: (params) => request(`/reports${qs(params)}`),

  /* settings */
  settings: () => request('/settings'),
  saveShop: (payload) => request('/settings/shop', { method: 'PATCH', body: payload }),
  saveAlerts: (payload) => request('/settings/alerts', { method: 'PATCH', body: payload }),
  saveIntegrations: (payload) => request('/settings/integrations', { method: 'PATCH', body: payload }),
  saveStorage: (payload) => request('/settings/storage', { method: 'PATCH', body: payload }),
  testStorage: (payload) => request('/settings/storage/test', { method: 'POST', body: payload }),
  saveBackupSettings: (payload) => request('/settings/backup', { method: 'PATCH', body: payload }),
  changePassword: (payload) => request('/settings/password', { method: 'POST', body: payload }),

  /* backups */
  backups: () => request('/backups'),
  createBackup: (includeImages = false) => request('/backups', { method: 'POST', body: { includeImages } }),
  deleteBackup: (name) => request(`/backups/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  importSnapshot: (payload) => request('/backups/import', { method: 'POST', body: payload }),
};

/** Triggers a browser download for a protected API path (session cookie is sent). */
export async function downloadFromApi(path, fallbackName = 'export.csv') {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin' });
  if (!response.ok) {
    let message = `Export failed (${response.status})`;
    try {
      const data = await response.json();
      if (data?.error) message = data.error;
    } catch {
      /* not JSON */
    }
    throw new ApiError(message, { status: response.status });
  }
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition);
  const filename = match ? decodeURIComponent(match[1]) : fallbackName;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return { filename, size: blob.size };
}
