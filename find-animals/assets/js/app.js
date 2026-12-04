/* ==========================================================================
   Find Animals — application
   Vanilla JS, no dependencies. Renders the collection from FA_DATA, translates
   the interface from FA_I18N, and opens a full detail view on click.
   ========================================================================== */
(function () {
  "use strict";

  var D = window.FA_DATA;
  var T = window.FA_I18N;
  if (!D || !T) return;

  document.documentElement.classList.remove("no-js");

  var reduceMotion =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false;

  /* ------------------------------- helpers -------------------------------- */
  function $(sel, ctx) {
    return (ctx || document).querySelector(sel);
  }
  function $$(sel, ctx) {
    return Array.prototype.slice.call((ctx || document).querySelectorAll(sel));
  }
  function esc(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function normalise(str) {
    return String(str)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[\u200e\u200f\u061c]/g, "");
  }

  /* ------------------------------ state ----------------------------------- */
  var STORE_KEY = "findanimals:lang";
  var lang = "en";
  var query = "";
  var activeClass = "all";
  var sortMode = "curated";
  var lastFocus = null;

  var LANGS = Object.keys(T);
  var STATUS = {
    CR: { label: "Critically Endangered", short: "CR", tone: "cr", note: "Facing an extremely high risk of extinction in the wild." },
    EN: { label: "Endangered", short: "EN", tone: "en", note: "Facing a very high risk of extinction in the wild." },
    VU: { label: "Vulnerable", short: "VU", tone: "vu", note: "Facing a high risk of extinction in the wild." },
    NT: { label: "Near Threatened", short: "NT", tone: "nt", note: "Close to qualifying for a threatened category." },
    LC: { label: "Least Concern", short: "LC", tone: "lc", note: "Widespread and currently not at risk." }
  };
  var CLASS_LABEL = {
    en: { mammal: "Mammals" },
    hi: { mammal: "स्तनपायी" },
    es: { mammal: "Mamíferos" },
    fr: { mammal: "Mammifères" },
    de: { mammal: "Säugetiere" },
    ja: { mammal: "哺乳類" },
    zh: { mammal: "哺乳纲" },
    ar: { mammal: "الثدييات" },
    ru: { mammal: "Млекопитающие" },
    bn: { mammal: "স্তন্যপায়ী" }
  };

  function t(key) {
    var dict = T[lang] || T.en;
    return dict[key] != null ? dict[key] : T.en[key] || key;
  }
  function fill(str, map) {
    return String(str).replace(/\{(\w+)\}/g, function (m, k) {
      return map[k] != null ? map[k] : m;
    });
  }
  function entry(id) {
    var sp = D[id];
    return sp.locales[lang] || sp.locales.en;
  }
  function speciesList() {
    return D.order.map(function (id) {
      return D[id];
    });
  }

  /* --------------------------- language plumbing -------------------------- */
  function setLang(next, opts) {
    if (!T[next]) next = "en";
    lang = next;
    opts = opts || {};

    var dict = T[lang];
    document.documentElement.lang = dict.htmlLang || lang;
    document.documentElement.dir = dict.dir || "ltr";

    /* interface strings */
    $$("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      var val = t(key);
      if (val) el.textContent = val;
    });
    $$("[data-i18n-placeholder]").forEach(function (el) {
      el.setAttribute("placeholder", t(el.getAttribute("data-i18n-placeholder")));
    });
    $$("[data-i18n-aria]").forEach(function (el) {
      el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria")));
    });

    /* document title + description follow the language */
    document.title =
      lang === "en"
        ? "Find Animals — every animal, in every language"
        : "Find Animals — " + t("tagline");

    $("#lang-current").textContent = dict.label;
    $("#lang-btn").setAttribute("aria-label", t("language") + ": " + dict.label);
    buildLangMenu();
    render();
    try {
      localStorage.setItem(STORE_KEY, lang);
    } catch (err) {
      /* storage can be unavailable; the app still works */
    }
    if (opts.announce) toast(dict.label);
  }

  function buildLangMenu() {
    var list = $("#lang-list");
    list.innerHTML = "";
    LANGS.forEach(function (code) {
      var d = T[code];
      var li = document.createElement("li");
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lang-opt";
      btn.setAttribute("role", "menuitemradio");
      btn.setAttribute("aria-checked", String(code === lang));
      btn.setAttribute("lang", d.htmlLang || code);
      btn.innerHTML =
        '<span class="lang-opt__name">' +
        esc(d.label) +
        "</span>" +
        '<span class="lang-opt__code">' +
        esc(code) +
        "</span>" +
        '<svg class="lang-opt__tick" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 8.5 3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      btn.addEventListener("click", function () {
        closeLangMenu();
        setLang(code, { announce: true });
      });
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  var langBtn = $("#lang-btn");
  var langMenu = $("#lang-menu");

  function openLangMenu() {
    langMenu.hidden = false;
    langBtn.setAttribute("aria-expanded", "true");
    var current = $('[aria-checked="true"]', langMenu);
    if (current) current.focus();
  }
  function closeLangMenu() {
    langMenu.hidden = true;
    langBtn.setAttribute("aria-expanded", "false");
  }
  function toggleLangMenu() {
    if (langMenu.hidden) openLangMenu();
    else closeLangMenu();
  }

  langBtn.addEventListener("click", function (e) {
    e.stopPropagation();
    toggleLangMenu();
  });
  document.addEventListener("click", function (e) {
    if (langMenu.hidden) return;
    if (langMenu.contains(e.target) || langBtn.contains(e.target)) return;
    closeLangMenu();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !langMenu.hidden) {
      closeLangMenu();
      langBtn.focus();
    }
  });
  var footerLang = $("[data-lang-open]");
  if (footerLang) {
    footerLang.addEventListener("click", function (e) {
      e.preventDefault();
      openLangMenu();
      langBtn.focus();
    });
  }

  /* ------------------------------ filtering ------------------------------- */
  function haystack(sp) {
    /* every language is searchable, so a Hindi query finds a lion too */
    var parts = [sp.scientific, sp.id];
    Object.keys(sp.locales).forEach(function (code) {
      var e = sp.locales[code];
      parts.push(e.name, e.aka, e.habitat, e.diet, e.range);
    });
    return normalise(parts.join(" \u00b7 "));
  }

  var HAY = {};
  D.order.forEach(function (id) {
    HAY[id] = haystack(D[id]);
  });

  function matches(sp) {
    if (activeClass !== "all" && sp.className !== activeClass) return false;
    if (!query) return true;
    var terms = normalise(query).split(/\s+/).filter(Boolean);
    return terms.every(function (term) {
      return HAY[sp.id].indexOf(term) !== -1;
    });
  }

  function visibleSpecies() {
    var list = speciesList().filter(matches);
    if (sortMode === "az") {
      list.sort(function (a, b) {
        return entry(a.id).name.localeCompare(entry(b.id).name, lang);
      });
    } else if (sortMode === "class") {
      list.sort(function (a, b) {
        return (
          a.className.localeCompare(b.className) ||
          entry(a.id).name.localeCompare(entry(b.id).name, lang)
        );
      });
    }
    return list;
  }

  /* -------------------------------- render -------------------------------- */
  var grid = $("#grid");
  var empty = $("#empty");
  var countEl = $("#result-count");
  var searchInput = $("#search");

  function cardHTML(sp, idx) {
    var e = entry(sp.id);
    var st = STATUS[sp.status] || STATUS.LC;
    return (
      '<button class="animal" type="button" data-open="' +
      esc(sp.id) +
      '" style="--i:' +
      idx +
      '" aria-haspopup="dialog" aria-label="' +
      esc(fill(t("viewAnimal"), { name: e.name })) +
      '">' +
      '<span class="animal__media">' +
      '<img src="assets/img/animals/' +
      esc(sp.img) +
      '-card.webp" alt="" width="620" height="827" loading="lazy" decoding="async">' +
      '<span class="animal__status status--' +
      st.tone +
      '">' +
      esc(sp.status) +
      "</span>" +
      '<span class="animal__hint">' +
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.4-4 6.5-4 6.5 4 6.5 4-2.4 4-6.5 4S1.5 8 1.5 8Z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="1.9" fill="currentColor"/></svg>' +
      esc(fill(t("tapHint"), { name: e.name })) +
      "</span>" +
      "</span>" +
      '<span class="animal__body">' +
      '<span class="animal__names">' +
      '<span class="animal__name">' +
      esc(e.name) +
      "</span>" +
      '<span class="animal__sci">' +
      esc(sp.scientific) +
      "</span>" +
      "</span>" +
      '<span class="animal__go" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
      "</span>" +
      "</button>"
    );
  }

  function renderChips() {
    var chips = $("#chips");
    var counts = { all: speciesList().length };
    speciesList().forEach(function (sp) {
      counts[sp.className] = (counts[sp.className] || 0) + 1;
    });
    var defs = [{ key: "all", label: t("filterAll") }];
    Object.keys(counts).forEach(function (k) {
      if (k === "all") return;
      defs.push({
        key: k,
        label: (CLASS_LABEL[lang] && CLASS_LABEL[lang][k]) || k
      });
    });

    chips.innerHTML = defs
      .map(function (d) {
        return (
          '<button class="chip" type="button" data-class="' +
          esc(d.key) +
          '" aria-pressed="' +
          String(d.key === activeClass) +
          '">' +
          esc(d.label) +
          '<span class="chip__n">' +
          (counts[d.key] || 0) +
          "</span></button>"
        );
      })
      .join("");

    $$(".chip", chips).forEach(function (btn) {
      btn.addEventListener("click", function () {
        activeClass = btn.getAttribute("data-class");
        $$(".chip", chips).forEach(function (b) {
          b.setAttribute("aria-pressed", String(b === btn));
        });
        render();
      });
    });
  }

  function render() {
    var list = visibleSpecies();

    grid.innerHTML = list
      .map(function (sp, i) {
        return '<li class="grid__cell">' + cardHTML(sp, i) + "</li>";
      })
      .join("");

    $$(".animal", grid).forEach(function (btn) {
      btn.addEventListener("click", function () {
        openAnimal(btn.getAttribute("data-open"), btn);
      });
    });

    empty.hidden = list.length > 0;
    if (!list.length) {
      $("#empty-title").textContent = fill(t("noResults"), { q: query || "\u2014" });
    }

    var total = D.order.length;
    countEl.textContent = query || activeClass !== "all"
      ? fill(t("showing"), { n: list.length, m: total })
      : fill(t("results"), { n: total });

    renderChips();
  }

  /* -------------------------------- search -------------------------------- */
  var debounce;
  searchInput.addEventListener("input", function () {
    var value = searchInput.value;
    clearTimeout(debounce);
    debounce = setTimeout(function () {
      if (searchInput.value !== value) return;
      query = value.trim();
      $("#search-clear").hidden = !query;
      render();
    }, 90);
  });
  $("#search-form").addEventListener("submit", function (e) {
    e.preventDefault();
    query = searchInput.value.trim();
    render();
    $("#collection").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
  });
  function clearSearch() {
    searchInput.value = "";
    query = "";
    $("#search-clear").hidden = true;
    render();
    searchInput.focus();
  }
  $("#search-clear").addEventListener("click", clearSearch);
  $("#empty-clear").addEventListener("click", function () {
    activeClass = "all";
    clearSearch();
  });

  document.addEventListener("keydown", function (e) {
    var tag = (document.activeElement && document.activeElement.tagName) || "";
    var typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    if (e.key === "/" && !typing && dialog.hidden) {
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });

  var sortEl = $("#sort");
  sortEl.addEventListener("change", function () {
    sortMode = sortEl.value;
    render();
  });

  /* ---------------------------- detail dialog ----------------------------- */
  var dialog = $("#dialog");
  var panel = $(".dialog__panel", dialog);
  var scrollBox = $("#dlg-scroll");
  var currentId = null;

  function relatedFor(id) {
    var sp = D[id];
    return D.order
      .filter(function (other) {
        return other !== id && D[other].className === sp.className && D[other].status === sp.status;
      })
      .concat(
        D.order.filter(function (other) {
          return other !== id && D[other].className === sp.className;
        })
      )
      .filter(function (v, i, arr) {
        return arr.indexOf(v) === i;
      })
      .slice(0, 3);
  }

  function factRow(key, value) {
    return (
      '<div class="facts__row"><dt class="facts__k">' +
      esc(key) +
      '</dt><dd class="facts__v">' +
      esc(value) +
      "</dd></div>"
    );
  }

  function renderDialog() {
    if (!currentId) return;
    var sp = D[currentId];
    var e = entry(currentId);
    var st = STATUS[sp.status] || STATUS.LC;

    var img = $("#dlg-img");
    img.src = "assets/img/animals/" + sp.img + "-full.webp";
    img.alt = e.name + " \u2014 " + sp.scientific;

    var statusEl = $("#dlg-status");
    statusEl.textContent = st.short + " \u00b7 " + st.label;
    statusEl.className = "status status--" + st.tone;

    $("#dlg-sci").textContent = sp.scientific;
    $("#dlg-aka").textContent = e.aka ? t("alsoCalled") + ": " + e.aka : "";
    $("#dlg-class").textContent =
      (CLASS_LABEL[lang] && CLASS_LABEL[lang][sp.className]) || sp.className;
    $("#dlg-name").textContent = e.name;
    $("#dlg-intro").textContent = e.intro;

    $("#dlg-facts").innerHTML =
      factRow(t("habitat"), e.habitat) +
      factRow(t("diet"), e.diet) +
      factRow(t("size"), e.size) +
      factRow(t("weight"), e.weight) +
      factRow(t("lifespan"), e.life) +
      factRow(t("speed"), e.speed) +
      factRow(t("range"), e.range) +
      factRow(t("classLabel"), (CLASS_LABEL[lang] && CLASS_LABEL[lang][sp.className]) || sp.className);

    $("#dlg-notes").innerHTML = e.facts
      .map(function (f) {
        return "<li>" + esc(f) + "</li>";
      })
      .join("");

    $("#dlg-conserve").innerHTML =
      '<span class="conserve__badge" style="background:' +
      statusColor(sp.status) +
      '">' +
      esc(sp.status) +
      "</span>" +
      '<span class="conserve__txt"><strong>' +
      esc(st.label) +
      "</strong><span>" +
      esc(st.note) +
      "</span></span>";

    $("#dlg-related").innerHTML = relatedFor(currentId)
      .map(function (rid) {
        var rsp = D[rid];
        var re = entry(rid);
        return (
          '<li><button class="related__btn" type="button" data-open="' +
          esc(rid) +
          '"><img src="assets/img/animals/' +
          esc(rsp.img) +
          '-card.webp" alt="" width="620" height="827" loading="lazy" decoding="async"><span>' +
          esc(re.name) +
          "</span></button></li>"
        );
      })
      .join("");

    $$("[data-open]", $("#dlg-related")).forEach(function (b) {
      b.addEventListener("click", function () {
        openAnimal(b.getAttribute("data-open"), null, true);
      });
    });

    scrollBox.scrollTop = 0;
  }

  function statusColor(code) {
    return (
      { CR: "#9b2c2c", EN: "#b4552d", VU: "#a1722a", NT: "#6d7a4a", LC: "#3d6b4a" }[code] ||
      "#3b4039"
    );
  }

  function openAnimal(id, trigger, keepDialog) {
    if (!D[id]) return;
    currentId = id;
    if (!keepDialog) lastFocus = trigger || document.activeElement;

    if (dialog.hidden) {
      dialog.hidden = false;
      document.body.classList.add("is-locked");
      renderDialog();
      panel.focus();
    } else {
      renderDialog();
    }
    history.replaceState(null, "", "#" + id);
  }

  function closeDialog() {
    if (dialog.hidden) return;
    dialog.classList.add("is-closing");
    var done = function () {
      dialog.classList.remove("is-closing");
      dialog.hidden = true;
      document.body.classList.remove("is-locked");
      currentId = null;
      history.replaceState(null, "", location.pathname + location.search);
      if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
    };
    if (reduceMotion) done();
    else setTimeout(done, 200);
  }

  $$("[data-close]", dialog).forEach(function (el) {
    el.addEventListener("click", closeDialog);
  });

  function step(delta) {
    var list = visibleSpecies();
    if (!list.length) return;
    var ids = list.map(function (s) {
      return s.id;
    });
    var i = ids.indexOf(currentId);
    var next = ids[(i + delta + ids.length) % ids.length];
    openAnimal(next, null, true);
  }
  $("#dlg-next").addEventListener("click", function () {
    step(1);
  });
  $("#dlg-prev").addEventListener("click", function () {
    step(-1);
  });

  /* focus trap + keyboard */
  document.addEventListener("keydown", function (e) {
    if (dialog.hidden) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeDialog();
      return;
    }
    if (e.key === "ArrowRight") {
      e.preventDefault();
      step(1);
      return;
    }
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      step(-1);
      return;
    }
    if (e.key !== "Tab") return;

    var focusables = $$(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      dialog
    ).filter(function (el) {
      return !el.hasAttribute("disabled") && el.offsetParent !== null;
    });
    if (!focusables.length) return;
    var first = focusables[0];
    var last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });

  /* a card clicked with a modifier opens nothing extra: keep it simple */

  /* --------------------------------- toast -------------------------------- */
  var toastEl = $("#toast");
  var toastTimer;
  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove("is-visible");
    }, 2000);
  }

  /* ------------------------------- header --------------------------------- */
  var head = $("#site-head");
  var lastY = -1;
  function onScroll() {
    var y = window.scrollY;
    if (y === lastY) return;
    lastY = y;
    head.classList.toggle("is-stuck", y > 6);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* --------------------------------- boot --------------------------------- */
  var saved = null;
  try {
    saved = localStorage.getItem(STORE_KEY);
  } catch (err) {
    saved = null;
  }
  var fromHash = location.hash.replace("#", "");
  var browserLang = (navigator.language || "en").slice(0, 2);

  setLang(saved || (T[browserLang] ? browserLang : "en"));

  if (fromHash && D[fromHash]) openAnimal(fromHash, null);

  /* expose a tiny API for tests and for anyone inspecting the page */
  window.FindAnimals = {
    setLang: function (code) {
      setLang(code);
    },
    open: function (id) {
      openAnimal(id, null);
    },
    close: closeDialog,
    get lang() {
      return lang;
    },
    get visible() {
      return visibleSpecies().map(function (s) {
        return s.id;
      });
    }
  };
})();
