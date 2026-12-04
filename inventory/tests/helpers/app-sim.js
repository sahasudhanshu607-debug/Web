'use strict';

/**
 * Loads the real front-end bundle (same files the browser downloads) inside
 * jsdom and drives it against a live StockRoom server. fetch calls are proxied
 * to the server with a shared cookie jar so authentication works exactly as in
 * a browser.
 */

const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM, VirtualConsole } = require('jsdom');

const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
const NODE_FETCH = globalThis.fetch.bind(globalThis);
let instanceCounter = 0;

function createCookieJar() {
  const jar = new Map();
  return {
    header() {
      return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    absorb(response) {
      const raw = response.headers.getSetCookie ? response.headers.getSetCookie() : [];
      for (const cookie of raw) {
        const [pair] = cookie.split(';');
        const index = pair.indexOf('=');
        if (index > 0) jar.set(pair.slice(0, index).trim(), pair.slice(index + 1).trim());
      }
    },
    clear() {
      jar.clear();
    },
    get size() {
      return jar.size;
    },
  };
}

async function blobToBuffer(value) {
  if (value && typeof value.arrayBuffer === 'function') {
    return Buffer.from(await value.arrayBuffer());
  }
  return Buffer.from(String(value));
}

/** Serialises FormData (strings + file blobs) into a multipart buffer. */
async function encodeMultipart(formData) {
  const boundary = `----StockRoomTest${Date.now()}${Math.random().toString(16).slice(2)}`;
  const parts = [];
  for (const [name, value] of formData.entries()) {
    const isFile = typeof value === 'object' && value !== null && typeof value.arrayBuffer === 'function';
    if (isFile) {
      const filename = value.name || `${name}.bin`;
      const type = value.type || 'application/octet-stream';
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${filename}"\r\nContent-Type: ${type}\r\n\r\n`));
      parts.push(await blobToBuffer(value));
      parts.push(Buffer.from('\r\n'));
    } else {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
    }
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(parts),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

class Browserless {
  constructor({ baseUrl, cookieJar }) {
    this.baseUrl = baseUrl;
    this.jar = cookieJar;
  }

  async fetch(url, options = {}) {
    const target = new URL(String(url), this.baseUrl);
    const headers = { ...(options.headers || {}) };
    const cookie = this.jar.header();
    if (cookie) headers.cookie = cookie;
    // jsdom Blobs are realm-specific and hang Node's FormData serializer, so
    // multipart bodies are encoded here from the FormData entries instead.
    let body = options.body;
    if (body && typeof body === 'object' && typeof body.entries === 'function' && options.method && options.method !== 'GET') {
      body = await encodeMultipart(body);
      delete headers['content-type'];
      headers['content-type'] = body.contentType;
      body = body.payload;
    }
    const response = await NODE_FETCH(target.href, { ...options, headers, body, redirect: 'manual' });
    this.jar.absorb(response);
    return response;
  }
}

async function createApp({ baseUrl = 'http://localhost:4000', credentials = null } = {}) {
  const jar = createCookieJar();
  if (credentials) {
    const response = await NODE_FETCH(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    });
    if (!response.ok) throw new Error(`login failed: ${response.status}`);
    jar.absorb(response);
  }

  const virtualConsole = new VirtualConsole();
  const consoleErrors = [];
  virtualConsole.on('warn', (message) => consoleErrors.push(new Error(String(message))));
  virtualConsole.on('log', () => {});
  virtualConsole.on('jsdomError', (error) => consoleErrors.push(error));
  virtualConsole.on('error', (message) => consoleErrors.push(new Error(String(message))));

  const html = `<!doctype html><html><head><title>test</title></head><body>
    <div id="boot" class="boot"><p>Loading</p></div>
    <div id="app" hidden></div>
    <div id="modal-root"></div>
    <div id="toast-root"></div>
  </body></html>`;

  const dom = new JSDOM(html, {
    url: `${baseUrl}/#/dashboard`,
    runScripts: 'outside-only',
    pretendToBeVisual: false,
    virtualConsole,
  });

  const { window } = dom;
  // The ESM modules under public/js are evaluated by Node, not jsdom, so the
  // browser globals a module reads at import time must exist on globalThis.
  globalThis.window = window;
  globalThis.document = window.document;
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
  globalThis.location = window.location;
  globalThis.localStorage = window.localStorage;
  globalThis.CustomEvent = window.CustomEvent;
  globalThis.Event = window.Event;
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  globalThis.CustomEvent = window.CustomEvent;
  globalThis.dispatchEvent = window.dispatchEvent.bind(window);
  globalThis.addEventListener = window.addEventListener.bind(window);
  globalThis.removeEventListener = window.removeEventListener.bind(window);
  globalThis.Node = window.Node;
  globalThis.Element = window.Element;
  globalThis.HTMLElement = window.HTMLElement;

  globalThis.Image = window.Image;
  globalThis.URL = window.URL;
  globalThis.Event = window.Event;
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 0);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
  const bridge = new Browserless({ baseUrl, cookieJar: jar });
  // Route the bundle's fetch (and Node's global fetch used by the modules) to
  // the live server, preserving cookies.
  // The bundle shares Node's global fetch. Each call is queued so the global
  // swap is never observed mid-flight by the test file's own fetch calls.
  let queue = Promise.resolve();
  window.fetch = (url, options) => {
    const run = queue.then(async () => {
      const previous = globalThis.fetch;
      Object.defineProperty(globalThis, 'fetch', { value: window.fetchForBundle, configurable: true, writable: true });
      try {
        return await bridge.fetch(url, options);
      } finally {
        Object.defineProperty(globalThis, 'fetch', { value: previous, configurable: true, writable: true });
      }
    });
    queue = run.catch(() => {});
    return run;
  };
  window.fetchForBundle = window.fetch;
  Object.defineProperty(globalThis, 'fetch', { value: window.fetch, configurable: true, writable: true });
  // Node's own FormData/Blob/File are what the fetch bridge (Node fetch)
  // understands, so hand those to the bundle rather than jsdom's versions.
  window.FormData = globalThis.FormData;
  window.Blob = globalThis.Blob;
  window.File = globalThis.File;
  window.URL.createObjectURL = () => 'blob:mock';
  window.URL.revokeObjectURL = () => {};
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.scrollTo = () => {};
  if (!window.Element.prototype.scrollIntoView) window.Element.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.confirm = () => true;

  const tick = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Polls until `predicate()` is truthy, flushing microtasks between checks. */
  async function waitFor(predicate, { timeout = 5000, label = 'condition' } = {}) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const value = predicate();
      if (value) return value;
      await tick(25);
    }
    throw new Error(`Timed out waiting for ${label}`);
  }

  async function waitForText(selector, text, options) {
    return waitFor(
      () => {
        const node = window.document.querySelector(selector);
        if (node && node.textContent.includes(text)) return node;
        return null;
      },
      { label: `${selector} containing "${text}"`, ...options },
    );
  }

  /** Loads the bundle and resolves once the shell is up (signed-in only). */
  async function boot() {
    await load();
    await waitFor(() => window.__stockroom, { label: 'app bootstrap', timeout: 20000 });
    return window.__stockroom;
  }

  /**
   * Loads the bundle and waits for either the app shell or the sign-in screen.
   * A unique query makes Node re-evaluate app.js per simulated browser, because
   * module instances (unlike a real page reload) are otherwise cached.
   */
  async function load() {
    const url = `${pathToFileURL(path.join(PUBLIC_DIR, 'js', 'app.js')).href}?browser=${++instanceCounter}`;
    await import(url);
    await waitFor(
      () => window.document.querySelector('#primary-nav') || window.document.querySelector('.auth-card'),
      { label: 'app or sign-in screen', timeout: 20000 },
    );
  }

  return {
    dom,
    window,
    document: window.document,
    jar,
    baseUrl,
    tick,
    waitFor,
    waitForText,
    boot,
    load,
    consoleErrors,
    close: () => dom.window.close(),
  };
}

module.exports = { createApp, createCookieJar };
