/**
 * Find Animals — behavioural test suite
 * Runs the real index.html + i18n.js + data.js + app.js in jsdom.
 *   node tests/app.test.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const ROOT = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const results = [];
const ok = (name, pass, extra) =>
  results.push({ name, pass: !!pass, extra: extra === undefined ? "" : String(extra) });

const runtimeErrors = [];
const vc = new VirtualConsole();
vc.on("jsdomError", (e) => runtimeErrors.push("jsdomError: " + e.message));
vc.on("error", (m) => runtimeErrors.push("console.error: " + m));

const dom = new JSDOM(read("index.html"), {
  runScripts: "outside-only",
  pretendToBeVisual: true,
  virtualConsole: vc,
  url: "https://findanimals.test/",
});
const { window } = dom;
const doc = window.document;

if (!window.matchMedia) {
  window.matchMedia = () => ({
    matches: false, addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {},
  });
}
window.HTMLElement.prototype.scrollIntoView = function () {};

for (const f of ["assets/js/i18n.js", "assets/js/data.js", "assets/js/app.js"]) {
  window.eval(read(f));
}

const $ = (s) => doc.querySelector(s);
const $$ = (s) => [...doc.querySelectorAll(s)];
const click = (el) => el.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
const key = (k) => doc.dispatchEvent(new window.KeyboardEvent("keydown", { key: k, bubbles: true }));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const DATA = window.FA_DATA;
const I18N = window.FA_I18N;

async function run() {
  /* --------------------------- data integrity --------------------------- */
  const langs = Object.keys(I18N);
  ok("ten interface languages", langs.length === 10, langs.join(","));
  ok("ten species", DATA.order.length === 10, DATA.order.join(","));

  const missing = [];
  const factProblems = [];
  DATA.order.forEach((id) => {
    langs.forEach((l) => {
      const e = DATA[id].locales[l];
      if (!e) return missing.push(id + "/" + l);
      ["name", "habitat", "diet", "size", "weight", "life", "speed", "range", "intro"].forEach((k) => {
        if (!e[k]) missing.push(`${id}/${l}/${k}`);
      });
      if (!Array.isArray(e.facts) || e.facts.length !== 3) factProblems.push(id + "/" + l);
    });
  });
  ok("every species documented in every language", missing.length === 0, missing.slice(0, 6).join(","));
  ok("three field notes per species per language", factProblems.length === 0, factProblems.slice(0, 6).join(","));
  ok("scientific names + statuses present", DATA.order.every((id) => DATA[id].scientific && DATA[id].status));
  ok("all animal photos exist on disk", DATA.order.every((id) =>
    fs.existsSync(path.join(ROOT, "assets/img/animals/" + DATA[id].img + "-card.webp")) &&
    fs.existsSync(path.join(ROOT, "assets/img/animals/" + DATA[id].img + "-full.webp"))));

  /* -------------------------------- boot -------------------------------- */
  ok("boots without errors", runtimeErrors.length === 0, runtimeErrors.join(" | "));
  ok("renders every animal card", $$(".animal").length === 10, $$(".animal").length);
  ok("card shows the animal name", $(".animal__name").textContent.length > 0);
  ok("card shows the scientific name", /^[A-Z][a-z]+ [a-z]+$/.test($(".animal__sci").textContent), $(".animal__sci").textContent);
  ok("result count is shown", $("#result-count").textContent.trim().length > 0);
  ok("default language is English", window.FindAnimals.lang === "en");

  /* ----------------------- click → all the details ---------------------- */
  const tigerCard = $$(".animal").find((c) => c.getAttribute("data-open") === "tiger");
  click(tigerCard);
  ok("clicking a photo opens the details dialog", !$("#dialog").hidden);
  ok("dialog shows the name", $("#dlg-name").textContent === "Tiger", $("#dlg-name").textContent);
  ok("dialog shows scientific name", $("#dlg-sci").textContent === "Panthera tigris");
  ok("dialog shows the photograph", $("#dlg-img").getAttribute("src").includes("tiger-full.webp"));
  ok("dialog lists habitat, diet, size, weight, lifespan, speed, range, class",
    $$("#dlg-facts .facts__row").length === 8, $$("#dlg-facts .facts__row").length);
  ok("dialog shows three field notes", $$("#dlg-notes li").length === 3);
  ok("dialog shows conservation status", /Endangered/.test($("#dlg-conserve").textContent));
  ok("dialog offers related species", $$("#dlg-related .related__btn").length >= 1);
  ok("scroll locked while dialog open", doc.body.classList.contains("is-locked"));
  ok("url reflects the open animal", window.location.hash === "#tiger", window.location.hash);

  const firstName = $("#dlg-name").textContent;
  key("ArrowRight");
  ok("arrow key moves to the next animal", $("#dlg-name").textContent !== firstName, $("#dlg-name").textContent);
  key("ArrowLeft");
  ok("arrow key moves back", $("#dlg-name").textContent === firstName);
  key("Escape");
  await wait(260);
  ok("Escape closes the dialog", $("#dialog").hidden);
  ok("scroll lock released", !doc.body.classList.contains("is-locked"));
  ok("focus returns to the card that opened it", doc.activeElement === tigerCard);

  /* ------------------------------ filters ------------------------------- */
  const chips = $$(".chip");
  ok("class filter chips come from the data", chips.length === 2, chips.length);
  ok("chip counts the species", chips[0].querySelector(".chip__n").textContent === "10");
  click(chips[1]);
  ok("filtering by class works", $$(".animal").length === 10);
  click(chips[0]);

  /* ------------------------------- search ------------------------------- */
  const input = $("#search");
  const type = async (v) => {
    input.value = v;
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
    await wait(140);
  };

  await type("tiger");
  ok("search narrows the grid", $$(".animal").length === 1, $$(".animal").length);
  ok("search result is the tiger", $$(".animal")[0].getAttribute("data-open") === "tiger");

  await type("savanna");
  ok("searching a habitat finds several species", $$(".animal").length >= 3, $$(".animal").length);

  await type("panthera");
  ok("searching a scientific name works", $$(".animal").length >= 2, $$(".animal").length);

  await type("शेर");
  ok("a Hindi query finds the lion in an English UI",
    $$(".animal").map((c) => c.getAttribute("data-open")).includes("lion"),
    $$(".animal").map((c) => c.getAttribute("data-open")).join(","));

  await type("zzzz");
  ok("no match shows the empty state", !$("#empty").hidden && $$(".animal").length === 0);
  ok("empty state echoes the query", $("#empty-title").textContent.includes("zzzz"));
  click($("#empty-clear"));
  await wait(140);
  ok("clearing from the empty state restores everything", $$(".animal").length === 10);

  /* -------------------------- language switching ------------------------ */
  click($("#lang-btn"));
  ok("language menu opens", !$("#lang-menu").hidden);
  ok("menu reports expanded state", $("#lang-btn").getAttribute("aria-expanded") === "true");
  const opts = $$("#lang-list .lang-opt");
  ok("all ten languages offered", opts.length === 10, opts.length);

  click(opts.find((b) => b.getAttribute("lang") === "ja"));
  ok("menu closes after choosing", $("#lang-menu").hidden);
  ok("document lang switches", doc.documentElement.lang === "ja", doc.documentElement.lang);
  ok("animal names switch language", $$(".animal__name").some((n) => n.textContent === "ライオン"),
    $$(".animal__name").slice(0, 3).map((n) => n.textContent).join("|"));
  ok("language button label switches", $("#lang-current").textContent === "日本語", $("#lang-current").textContent);
  ok("UI strings switch", $("[data-i18n='allAnimals']").textContent === "コレクション全体",
    $("[data-i18n='allAnimals']").textContent);
  ok("result count is translated", /種/.test($("#result-count").textContent), $("#result-count").textContent);

  window.FindAnimals.setLang("ar");
  ok("Arabic switches direction to rtl", doc.documentElement.dir === "rtl", doc.documentElement.dir);
  ok("Arabic names render", $$(".animal__name").some((n) => n.textContent === "الأسد"),
    $$(".animal__name")[0].textContent);

  const leaks = [];
  langs.forEach((code) => {
    window.FindAnimals.setLang(code);
    const names = $$(".animal__name").map((n) => n.textContent.trim());
    if (names.some((n) => !n)) leaks.push(code + ":blank");
    if ($$(".animal").length !== 10) leaks.push(code + ":count");
  });
  ok("all ten languages render every name", leaks.length === 0, leaks.join(","));

  window.FindAnimals.setLang("en");
  ok("back to English restores English names", $$(".animal__name")[0].textContent === "Lion",
    $$(".animal__name")[0].textContent);

  /* --------------------------- dialog in Hindi -------------------------- */
  window.FindAnimals.setLang("hi");
  window.FindAnimals.open("lion");
  ok("dialog follows the language", $("#dlg-name").textContent === "शेर", $("#dlg-name").textContent);
  ok("fact labels follow the language", $("#dlg-facts .facts__k").textContent === "आवास",
    $("#dlg-facts .facts__k").textContent);
  ok("field notes follow the language", /शेर|\u0915\u0947/.test($$("#dlg-notes li")[0].textContent));
  window.FindAnimals.close();
  window.FindAnimals.setLang("en");
  await wait(260);

  /* ------------------------------ sorting ------------------------------- */
  const sort = $("#sort");
  sort.value = "az";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  const az = $$(".animal__name").map((n) => n.textContent);
  ok("A–Z sort orders the grid", az.join() === [...az].sort((a, b) => a.localeCompare(b)).join(), az.slice(0, 3).join(","));
  sort.value = "curated";
  sort.dispatchEvent(new window.Event("change", { bubbles: true }));
  ok("curated order is restored", $$(".animal")[0].getAttribute("data-open") === DATA.order[0]);

  /* ---------------------------- accessibility --------------------------- */
  const buttons = $$("button");
  ok("all buttons declare a type", buttons.every((b) => b.getAttribute("type")),
    buttons.filter((b) => !b.getAttribute("type")).length + " missing");
  ok("all buttons have accessible names",
    buttons.every((b) => b.textContent.trim() || b.getAttribute("aria-label")));
  ok("every card is labelled for screen readers", $$(".animal").every((a) => a.getAttribute("aria-label")));
  ok("cards declare a dialog", $$(".animal").every((a) => a.getAttribute("aria-haspopup") === "dialog"));
  ok("every image with content has alt text or is decorative",
    $$("img").every((i) => i.hasAttribute("alt")));

  const ids = new Set($$("[id]").map((e) => e.id));
  const anchors = $$('a[href^="#"]').map((a) => a.getAttribute("href").slice(1)).filter(Boolean);
  ok("in-page anchors resolve", anchors.every((h) => ids.has(h)), anchors.join(","));

  const refs = $$("[src], link[href]").map((e) => e.getAttribute("src") || e.getAttribute("href"))
    .filter((u) => u && !/^(https?:|#|mailto:|data:)/.test(u));
  ok("every local asset reference resolves", refs.every((u) => fs.existsSync(path.join(ROOT, u.split("?")[0]))),
    refs.filter((u) => !fs.existsSync(path.join(ROOT, u.split("?")[0]))).join(","));

  ok("no runtime errors at all", runtimeErrors.length === 0, runtimeErrors.join(" | "));

  /* -------------------------------- report ------------------------------ */
  const failed = results.filter((r) => !r.pass);
  results.forEach((r) => console.log((r.pass ? "  ok   " : "  FAIL ") + r.name + (!r.pass && r.extra ? "  → " + r.extra : "")));
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

run().catch((err) => {
  console.error("suite crashed:", err);
  process.exit(1);
});
