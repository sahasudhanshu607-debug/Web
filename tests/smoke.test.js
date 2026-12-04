/**
 * Kiln landing page — smoke test suite
 *
 * Runs the real index.html plus the real assets/js/main.js inside jsdom and
 * asserts behaviour, accessibility invariants and asset integrity.
 *
 *   npm install && npm test
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const js = fs.readFileSync(path.join(ROOT, "assets/js/main.js"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "assets/css/styles.css"), "utf8");

const results = [];
const ok = (name, pass, extra) => results.push({ name, pass: !!pass, extra: extra || "" });

const runtimeErrors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => runtimeErrors.push("jsdomError: " + e.message));
vc.on("error", (m) => runtimeErrors.push("console.error: " + m));

const dom = new JSDOM(html, {
  runScripts: "dangerously",
  pretendToBeVisual: true,
  virtualConsole: vc,
  url: "https://kiln.dev/",
});
const { window } = dom;
const doc = window.document;

if (!window.matchMedia) {
  window.matchMedia = () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  });
}

const script = doc.createElement("script");
script.textContent = js;
doc.body.appendChild(script);

const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));

/* ------------------------------- boot ---------------------------------- */
ok("JS boots and removes the no-js class", !doc.documentElement.classList.contains("no-js"));

/* --------------------------- trace explorer ---------------------------- */
ok("renders every span in the run", doc.querySelectorAll(".span-row").length === 11);

const counts = ["all", "llm", "tool", "eval", "error"]
  .map((k) => doc.querySelector(`[data-count-key="${k}"]`).textContent)
  .join(",");
ok("filter badges are derived from span data", counts === "11,3,4,2,1", counts);

ok("root span is shown by default", doc.querySelector("[data-detail-name]").textContent === "agent.run");

const errorRow = [...doc.querySelectorAll(".span-row")].find((r) =>
  r.textContent.includes("tool.refund.create")
);
click(errorRow);
ok("clicking a span updates the detail panel", doc.querySelector("[data-detail-name]").textContent === "tool.refund.create");
ok("error spans render an error chip", doc.querySelector("[data-detail-status]").classList.contains("chip--err"));
ok("attributes table is populated", doc.querySelectorAll("[data-detail-attrs] .attrs__row").length >= 5);

const llmFilter = doc.querySelector('[data-filter="llm"]');
click(llmFilter);
ok("type filter narrows the list", doc.querySelectorAll(".span-row").length === 3);
ok("filter exposes aria-pressed", llmFilter.getAttribute("aria-pressed") === "true");

click(doc.querySelector('[data-filter="all"]'));
const search = doc.querySelector("#span-search");
search.value = "refund";
search.dispatchEvent(new window.Event("input", { bubbles: true }));

setTimeout(() => {
  ok("search filters spans by name", doc.querySelectorAll(".span-row").length === 2, doc.querySelectorAll(".span-row").length);

  click(doc.querySelector("[data-reset-filters]"));
  ok("reset restores every span", doc.querySelectorAll(".span-row").length === 11);

  /* -------------------------------- tabs -------------------------------- */
  const tab2 = doc.querySelector("#tab-2");
  click(tab2);
  ok("tabs switch panels", doc.querySelector("#panel-2").hidden === false && doc.querySelector("#panel-1").hidden === true);
  ok("tabs update aria-selected", tab2.getAttribute("aria-selected") === "true");
  tab2.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  ok("tabs support arrow keys", doc.querySelector("#panel-3").hidden === false);

  /* ------------------------------ pricing ------------------------------- */
  click(doc.querySelector('[data-billing="annual"]'));
  const annual = [...doc.querySelectorAll("[data-price-monthly]")].map((e) => e.textContent);
  ok("annual billing applies discounted price", annual.includes("$63"), annual.join("|"));
  ok("annual billing updates the period label", doc.body.textContent.includes("/ month, billed yearly"));
  click(doc.querySelector('[data-billing="monthly"]'));
  ok("monthly billing restores list price", [...doc.querySelectorAll("[data-price-monthly]")].map((e) => e.textContent).includes("$79"));

  /* -------------------------------- FAQ --------------------------------- */
  const faq = [...doc.querySelectorAll("[data-faq] details")];
  faq[0].open = true;
  faq[0].dispatchEvent(new window.Event("toggle"));
  faq[1].open = true;
  faq[1].dispatchEvent(new window.Event("toggle"));
  ok("FAQ keeps a single answer open", !faq[0].open && faq[1].open);

  /* ----------------------------- mobile nav ----------------------------- */
  const toggle = doc.querySelector("#menu-toggle");
  click(toggle);
  ok("mobile menu opens and reports state", !doc.querySelector("#mobile-menu").hidden && toggle.getAttribute("aria-expanded") === "true");
  ok("mobile menu locks background scroll", doc.body.classList.contains("is-locked"));
  click(doc.querySelector("#mobile-menu a"));
  ok("mobile menu closes on navigation", doc.querySelector("#mobile-menu").hidden);

  /* ------------------------------- copy --------------------------------- */
  const copyBtn = doc.querySelector('[data-copy-target="snippet-otel"]');
  click(copyBtn);
  ok("copy buttons give feedback", copyBtn.classList.contains("is-copied") || doc.querySelector("#toast").textContent.length > 0);

  /* --------------------------- accessibility ---------------------------- */
  const ids = new Set([...doc.querySelectorAll("[id]")].map((e) => e.id));
  const anchors = [...doc.querySelectorAll('a[href^="#"]')]
    .map((a) => a.getAttribute("href").slice(1))
    .filter((h) => h);
  ok("every in-page anchor resolves", anchors.every((h) => ids.has(h)), anchors.filter((h) => !ids.has(h)).join(","));

  const buttons = [...doc.querySelectorAll("button")];
  ok("all buttons declare a type", buttons.every((b) => b.getAttribute("type")));
  ok("all buttons have accessible names", buttons.every((b) => b.textContent.trim() || b.getAttribute("aria-label")));

  const svgs = [...doc.querySelectorAll("svg")];
  ok("decorative svgs are hidden from AT", svgs.every((s) => s.hasAttribute("aria-hidden") || s.getAttribute("role") || s.closest("[aria-hidden]")));

  ok("page exposes a single h1", doc.querySelectorAll("h1").length === 1);

  /* ----------------------------- integrity ------------------------------ */
  ["assets/css/styles.css", "assets/js/main.js", "assets/fonts/geist-latin.woff2",
   "assets/fonts/geist-mono-latin.woff2", "assets/img/og.png", "assets/img/icon-192.png",
   "assets/img/favicon.svg", "site.webmanifest"]
    .forEach((f) => ok("asset present: " + f, fs.existsSync(path.join(ROOT, f))));

  const refs = [...doc.querySelectorAll("[src],[href]")]
    .map((e) => e.getAttribute("src") || e.getAttribute("href"))
    .filter((u) => u && !/^(https?:|#|mailto:|data:)/.test(u));
  const missing = refs.filter((u) => !fs.existsSync(path.join(ROOT, u.split("?")[0])));
  ok("every local reference resolves", missing.length === 0, missing.join(","));

  ok("no stylesheet/script classes are undefined", ["is-stuck", "is-in", "is-locked", "is-selected", "is-copied", "span-row__bar", "attrs__row"]
    .every((c) => css.includes("." + c)));

  ok("no runtime script errors", runtimeErrors.length === 0, runtimeErrors.join(" | "));

  /* ------------------------------ report -------------------------------- */
  const failed = results.filter((r) => !r.pass);
  results.forEach((r) => console.log((r.pass ? "  ok  " : "  FAIL ") + r.name + (!r.pass && r.extra ? "  → " + r.extra : "")));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}, 160);
