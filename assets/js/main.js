/* ==========================================================================
   Kiln — interaction layer
   No dependencies. Progressive enhancement: page is complete without JS.
   ========================================================================== */
(function () {
  "use strict";

  var root = document.documentElement;
  root.classList.remove("no-js");

  function media(query) {
    return typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false;
  }
  var reduceMotion = media("(prefers-reduced-motion: reduce)");
  var finePointer = media("(hover: hover) and (pointer: fine)");

  function $(sel, ctx) {
    return (ctx || document).querySelector(sel);
  }
  function $$(sel, ctx) {
    return Array.prototype.slice.call((ctx || document).querySelectorAll(sel));
  }

  /* ------------------------------- Toast ---------------------------------- */
  var toastEl = $("#toast");
  var toastTimer;
  function toast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove("is-visible");
    }, 2200);
  }

  /* ------------------------------ Header ---------------------------------- */
  var nav = $("#site-nav");
  var lastY = -1;
  function onScroll() {
    var y = window.scrollY;
    if (y === lastY) return;
    lastY = y;
    if (nav) nav.classList.toggle("is-stuck", y > 8);
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* --------------------------- Mobile menu -------------------------------- */
  var menuToggle = $("#menu-toggle");
  var mobileMenu = $("#mobile-menu");

  function setMenu(open) {
    if (!menuToggle || !mobileMenu) return;
    menuToggle.setAttribute("aria-expanded", String(open));
    menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    mobileMenu.hidden = !open;
    document.body.classList.toggle("is-locked", open);
  }

  if (menuToggle && mobileMenu) {
    menuToggle.addEventListener("click", function () {
      setMenu(menuToggle.getAttribute("aria-expanded") !== "true");
    });
    $$("a", mobileMenu).forEach(function (a) {
      a.addEventListener("click", function () {
        setMenu(false);
      });
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && menuToggle.getAttribute("aria-expanded") === "true") {
        setMenu(false);
        menuToggle.focus();
      }
    });
    window.addEventListener("resize", function () {
      if (window.innerWidth > 860) setMenu(false);
    });
  }

  /* ---------------------- Scroll reveal + in-view bars --------------------- */
  var revealEls = $$("[data-reveal], .tile");
  if ("IntersectionObserver" in window && !reduceMotion) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -8% 0px" }
    );
    revealEls.forEach(function (el) {
      io.observe(el);
    });
  } else {
    revealEls.forEach(function (el) {
      el.classList.add("is-in");
    });
  }

  /* -------------------------- Active nav link ----------------------------- */
  var navLinks = $$(".nav__link");
  var sections = navLinks
    .map(function (link) {
      var id = link.getAttribute("href");
      var target = id && id.length > 1 ? $(id) : null;
      return target ? { link: link, target: target } : null;
    })
    .filter(Boolean);

  if ("IntersectionObserver" in window && sections.length) {
    var navIO = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          var match = sections.filter(function (s) {
            return s.target === entry.target;
          })[0];
          if (!match) return;
          navLinks.forEach(function (l) {
            l.classList.remove("is-active");
            l.removeAttribute("aria-current");
          });
          match.link.classList.add("is-active");
          match.link.setAttribute("aria-current", "true");
        });
      },
      { rootMargin: "-45% 0px -50% 0px" }
    );
    sections.forEach(function (s) {
      navIO.observe(s.target);
    });
  }

  /* ----------------------------- Copy buttons ----------------------------- */
  $$("[data-copy-target]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var target = document.getElementById(btn.getAttribute("data-copy-target"));
      if (!target) return;
      /* innerText is layout-dependent and absent in some engines; fall back to
         textContent and normalise non-breaking spaces for the clipboard. */
      var raw =
        typeof target.innerText === "string" && target.innerText
          ? target.innerText
          : target.textContent || "";
      var text = raw.replace(/\u00a0/g, " ").replace(/\n{3,}/g, "\n\n");

      var done = function () {
        var label = $(".copy-btn__label", btn);
        btn.classList.add("is-copied");
        if (label) label.textContent = "Copied";
        toast("Copied to clipboard");
        setTimeout(function () {
          btn.classList.remove("is-copied");
          if (label) label.textContent = "Copy";
        }, 1800);
      };

      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(done).catch(fallbackCopy);
      } else {
        fallbackCopy();
      }

      function fallbackCopy() {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try {
          document.execCommand("copy");
          done();
        } catch (err) {
          toast("Copy failed — select the text manually");
        }
        document.body.removeChild(ta);
      }
    });
  });

  /* ------------------------------- Tabs ----------------------------------- */
  $$("[data-tabs]").forEach(function (group) {
    var tabs = $$('[role="tab"]', group);
    var panels = $$('[role="tabpanel"]', group);

    function activate(index, focus) {
      tabs.forEach(function (tab, i) {
        var selected = i === index;
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
        if (panels[i]) panels[i].hidden = !selected;
      });
      if (focus) tabs[index].focus();
    }

    tabs.forEach(function (tab, i) {
      tab.addEventListener("click", function () {
        activate(i, false);
      });
      tab.addEventListener("keydown", function (e) {
        var next = null;
        if (e.key === "ArrowRight" || e.key === "ArrowDown") next = (i + 1) % tabs.length;
        if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = (i - 1 + tabs.length) % tabs.length;
        if (e.key === "Home") next = 0;
        if (e.key === "End") next = tabs.length - 1;
        if (next === null) return;
        e.preventDefault();
        activate(next, true);
      });
    });
  });

  /* ---------------------------- Pricing toggle ---------------------------- */
  var billingOpts = $$("[data-billing]");
  function setBilling(mode) {
    billingOpts.forEach(function (opt) {
      var active = opt.getAttribute("data-billing") === mode;
      opt.classList.toggle("is-active", active);
      opt.setAttribute("aria-pressed", String(active));
    });
    $$("[data-price-monthly]").forEach(function (el) {
      var value = el.getAttribute(mode === "annual" ? "data-price-annual" : "data-price-monthly");
      if (value) el.textContent = value;
    });
    $$("[data-period-monthly]").forEach(function (el) {
      var value = el.getAttribute(
        mode === "annual" ? "data-period-annual" : "data-period-monthly"
      );
      if (value) el.textContent = value;
    });
  }
  billingOpts.forEach(function (opt) {
    opt.addEventListener("click", function () {
      setBilling(opt.getAttribute("data-billing"));
    });
  });

  /* ------------------------------ Counters -------------------------------- */
  function animateCount(el) {
    var target = parseFloat(el.getAttribute("data-count-to"));
    if (isNaN(target)) return;
    var decimals = parseInt(el.getAttribute("data-decimals") || "0", 10);
    var suffix = el.getAttribute("data-suffix") || "";
    if (reduceMotion) {
      el.textContent = target.toFixed(decimals) + suffix;
      return;
    }
    var duration = 1100;
    var start = null;
    function step(ts) {
      if (start === null) start = ts;
      var p = Math.min((ts - start) / duration, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = (target * eased).toFixed(decimals) + suffix;
      if (p < 1) requestAnimationFrame(step);
      else el.textContent = target.toFixed(decimals) + suffix;
    }
    requestAnimationFrame(step);
  }

  var counters = $$("[data-count-to]");
  if (counters.length) {
    if ("IntersectionObserver" in window) {
      var cIO = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (!entry.isIntersecting) return;
            animateCount(entry.target);
            cIO.unobserve(entry.target);
          });
        },
        { threshold: 0.6 }
      );
      counters.forEach(function (el) {
        cIO.observe(el);
      });
    } else {
      counters.forEach(animateCount);
    }
  }

  /* --------------------------- Card spotlight ------------------------------ */
  if (finePointer && !reduceMotion) {
    $$(".card").forEach(function (card) {
      card.addEventListener("pointermove", function (e) {
        var r = card.getBoundingClientRect();
        card.style.setProperty("--mx", ((e.clientX - r.left) / r.width) * 100 + "%");
        card.style.setProperty("--my", ((e.clientY - r.top) / r.height) * 100 + "%");
      });
    });
  }

  /* ------------------------------ FAQ (one open) -------------------------- */
  var faqItems = $$("[data-faq] details");
  faqItems.forEach(function (item) {
    item.addEventListener("toggle", function () {
      if (!item.open) return;
      faqItems.forEach(function (other) {
        if (other !== item) other.open = false;
      });
    });
  });

  /* ------------------------------ Footer year ----------------------------- */
  var year = $("#year");
  if (year) year.textContent = String(new Date().getFullYear());

  /* ======================================================================
     Trace explorer
     ====================================================================== */
  var SPANS = [
    {
      id: "root",
      name: "agent.run",
      type: "agent",
      start: 0,
      dur: 4280,
      depth: 0,
      status: "ok",
      attrs: {
        "agent.name": "support-triage",
        "agent.version": "v2.7.1",
        "run.id": "run_8f2c41a",
        "input.ticket_id": "TCK-99312",
        "step.count": "6",
        "retry.count": "1",
        "token.total": "9711",
        "cost.usd": "0.0431",
      },
      payload:
        '{\n  "ticket_id": "TCK-99312",\n  "from": "dana@northwind.co",\n  "subject": "Duplicate charge on invoice 4471"\n}',
      color: "agent",
    },
    {
      id: "classify",
      name: "llm.classify",
      type: "llm",
      start: 24,
      dur: 1120,
      depth: 1,
      status: "ok",
      attrs: {
        "gen_ai.request.model": "gpt-4.1-mini",
        "gen_ai.usage.input_tokens": "1862",
        "gen_ai.usage.output_tokens": "44",
        "completion.finish_reason": "stop",
        "prompt.hash": "9c1f0be",
      },
      payload:
        '{\n  "intent": "billing.duplicate_charge",\n  "confidence": 0.97,\n  "needs_refund_review": true,\n  "entities": { "invoice": "4471", "amount_usd": 128.0 }\n}',
      color: "llm",
    },
    {
      id: "tickets_get",
      name: "tool.tickets.get",
      type: "tool",
      start: 1152,
      dur: 210,
      depth: 2,
      status: "ok",
      attrs: {
        "tool.name": "tickets.get",
        "tool.call_id": "call_1a4e",
        "http.status_code": "200",
        "server.latency_ms": "188",
      },
      payload:
        '{\n  "id": "TCK-99312",\n  "customer": { "id": "cus_8812", "plan": "scale", "tenure_months": 31 },\n  "history": [\n    { "invoice": "4471", "status": "paid", "amount_usd": 128.0, "charged_twice": true }\n  ]\n}',
      color: "tool",
    },
    {
      id: "kb_search",
      name: "tool.kb.search",
      type: "tool",
      start: 1390,
      dur: 120,
      depth: 2,
      status: "ok",
      attrs: {
        "tool.name": "kb.search",
        "query": "duplicate charge refund policy",
        "results.count": "4",
        "top.score": "0.88",
      },
      payload:
        '[{ "doc": "refund-policy", "section": "Duplicate charges", "score": 0.88, "excerpt": "Duplicates within 60 days are refunded automatically after verification." }]',
      color: "tool",
    },
    {
      id: "plan",
      name: "llm.plan",
      type: "llm",
      start: 1370,
      dur: 1860,
      depth: 1,
      status: "ok",
      attrs: {
        "gen_ai.request.model": "gpt-4.1",
        "gen_ai.usage.input_tokens": "4120",
        "gen_ai.usage.output_tokens": "510",
        "prompt.hash": "3ab77c2",
        "temperature": "0.2",
      },
      payload:
        '{\n  "plan": [\n    "confirm duplicate via ledger",\n    "issue refund for 128.00",\n    "draft apology with reference id"\n  ],\n  "risk": "medium",\n  "requires_tool": ["refund.create"]\n}',
      color: "llm",
    },
    {
      id: "refund_create",
      name: "tool.refund.create",
      type: "tool",
      start: 3240,
      dur: 900,
      depth: 2,
      status: "error",
      attrs: {
        "tool.name": "refund.create",
        "http.status_code": "503",
        "error.type": "UpstreamUnavailable",
        "retry.attempt": "1",
        "idempotency_key": "rf_8f2c41a_1",
      },
      payload:
        '{\n  "error": "payments_api_unavailable",\n  "message": "Upstream payments service returned 503 after 900ms",\n  "retryable": true\n}',
      color: "err",
    },
    {
      id: "refund_retry",
      name: "tool.refund.retry",
      type: "tool",
      start: 4150,
      dur: 480,
      depth: 3,
      status: "ok",
      attrs: {
        "tool.name": "refund.create",
        "retry.attempt": "2",
        "backoff.ms": "1200",
        "idempotency_key": "rf_8f2c41a_1",
        "refund.id": "rf_55c2",
      },
      payload:
        '{\n  "refund": { "id": "rf_55c2", "amount_usd": 128.0, "status": "succeeded" },\n  "balance_after_usd": 0.0\n}',
      color: "tool",
    },
    {
      id: "draft",
      name: "llm.draft_reply",
      type: "llm",
      start: 4280,
      dur: 640,
      depth: 2,
      status: "ok",
      attrs: {
        "gen_ai.request.model": "gpt-4.1-mini",
        "gen_ai.usage.input_tokens": "3110",
        "gen_ai.usage.output_tokens": "65",
        "prompt.hash": "71de4a9",
      },
      payload:
        '"Hi Dana — confirmed: invoice 4471 was charged twice. I refunded $128.00 to your original card (ref rf_55c2). It should appear within 3–5 business days."',
      color: "llm",
    },
    {
      id: "guardrail",
      name: "guardrail.policy_check",
      type: "guard",
      start: 4930,
      dur: 60,
      depth: 2,
      status: "ok",
      attrs: {
        "guard.rule_set": "support.reply.v4",
        "checks": "3",
        "pii.detected": "false",
        "pii.redactions": "0",
      },
      payload: '{ "allowed": true, "violations": [], "rules_evaluated": ["no_pii", "no_policy_commit", "tone"] }',
      color: "guard",
    },
    {
      id: "eval_ground",
      name: "eval.groundedness",
      type: "eval",
      start: 5002,
      dur: 210,
      depth: 1,
      status: "ok",
      attrs: {
        "eval.name": "groundedness",
        "eval.judge": "gpt-4.1-mini",
        "eval.score": "0.94",
        "eval.threshold": "0.85",
        "eval.result": "pass",
      },
      payload:
        '{ "score": 0.94, "threshold": 0.85, "passed": true, "unsupported_claims": 0, "claims_verified": 3 }',
      color: "eval",
    },
    {
      id: "eval_pii",
      name: "eval.no_pii",
      type: "eval",
      start: 5220,
      dur: 140,
      depth: 1,
      status: "warn",
      attrs: {
        "eval.name": "no_pii",
        "eval.judge": "deterministic",
        "eval.score": "0.71",
        "eval.threshold": "0.80",
        "eval.result": "warn",
      },
      payload:
        '{ "score": 0.71, "threshold": 0.80, "passed": false,\n  "findings": [{ "kind": "card_last4", "text": "•••• 4471", "severity": "low" }] }',
      color: "eval",
    },
  ];

  var TOTAL = 5400; /* trace window used to lay out the waterfall */
  var listEl = $("#span-list");
  var emptyEl = $("#span-empty");
  var detailEl = $("#span-detail");

  if (listEl && detailEl) {
    var activeFilter = "all";
    var query = "";
    var selectedId = "root";
    var visible = [];
    var rowEls = {};

    var fmt = function (ms) {
      return ms >= 1000 ? (ms / 1000).toFixed(2) + "s" : ms + "ms";
    };

    function matches(span) {
      if (activeFilter === "error" && span.status !== "error") return false;
      if (activeFilter === "llm" && span.type !== "llm") return false;
      if (activeFilter === "tool" && span.type !== "tool") return false;
      if (activeFilter === "eval" && span.type !== "eval") return false;
      if (query && span.name.toLowerCase().indexOf(query) === -1) return false;
      return true;
    }

    function buildRows() {
      listEl.innerHTML = "";
      visible = [];
      rowEls = {};

      SPANS.forEach(function (span) {
        if (!matches(span)) return;
        visible.push(span);

        var li = document.createElement("li");
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "span-row" + (span.depth > 0 ? " is-child" : "");
        if (span.id === selectedId) btn.setAttribute("aria-current", "true");
        btn.setAttribute("data-span", span.id);
        btn.style.animationDelay = visible.length * 18 + "ms";

        var left = Math.min((span.start / TOTAL) * 100, 99);
        var width = Math.max((span.dur / TOTAL) * 100, 0.8);

        var statusFlag =
          span.status === "error"
            ? '<span class="span-row__flag">err</span>'
            : span.status === "warn"
            ? '<span class="span-row__flag" style="color:#f7cd76;border-color:rgba(245,185,66,.3)">warn</span>'
            : "";

        btn.innerHTML =
          '<span class="span-row__name"><span class="dot dot--' +
          span.color +
          '"></span><span>' +
          span.name +
          "</span>" +
          statusFlag +
          "</span>" +
          '<span class="span-row__track"><span class="span-row__bar" style="--o:' +
          left +
          "%;--w:" +
          width +
          "%;background:" +
          barColor(span.color) +
          '"></span></span>' +
          '<span class="span-row__dur mono">' +
          fmt(span.dur) +
          "</span>";

        btn.addEventListener("click", function () {
          select(span.id, true);
        });

        li.appendChild(btn);
        listEl.appendChild(li);
        rowEls[span.id] = btn;
      });

      if (emptyEl) emptyEl.hidden = visible.length > 0;

      if (visible.length && !visible.some(function (s) { return s.id === selectedId; })) {
        select(visible[0].id, false);
      } else {
        renderDetail();
      }
    }

    function barColor(type) {
      switch (type) {
        case "agent":
          return "linear-gradient(90deg,#ff8f66,#ff6a3d)";
        case "llm":
          return "#8b74f0";
        case "tool":
          return "#38a8b4";
        case "err":
          return "repeating-linear-gradient(-45deg,#ff6b6b,#ff6b6b 3px,#c94040 3px,#c94040 6px)";
        case "eval":
          return "#45b981";
        default:
          return "#6b6b78";
      }
    }

    function spanById(id) {
      return SPANS.filter(function (s) { return s.id === id; })[0];
    }

    function select(id, focusRow) {
      selectedId = id;
      Object.keys(rowEls).forEach(function (key) {
        var on = key === id;
        rowEls[key].classList.toggle("is-selected", on);
        if (on) rowEls[key].setAttribute("aria-current", "true");
        else rowEls[key].removeAttribute("aria-current");
        if (on && focusRow) rowEls[key].focus();
      });
      renderDetail();
    }

    function renderDetail() {
      var span = spanById(selectedId);
      if (!span) return;

      var statusEl = $("[data-detail-status]", detailEl);
      if (statusEl) {
        statusEl.className =
          "chip " +
          (span.status === "error" ? "chip--err" : span.status === "warn" ? "chip--warn" : "chip--ok");
        statusEl.textContent = span.status;
      }
      $("[data-detail-name]", detailEl).textContent = span.name;

      var end = span.start + span.dur;
      $("[data-detail-meta]", detailEl).textContent =
        fmt(span.dur) + " · " + fmt(span.start) + " → " + fmt(end) + " · span_" + span.id;

      var attrsEl = $("[data-detail-attrs]", detailEl);
      attrsEl.innerHTML = "";
      Object.keys(span.attrs).forEach(function (key) {
        var row = document.createElement("div");
        row.className = "attrs__row";
        var dt = document.createElement("dt");
        dt.textContent = key;
        var dd = document.createElement("dd");
        dd.textContent = span.attrs[key];
        row.appendChild(dt);
        row.appendChild(dd);
        attrsEl.appendChild(row);
      });

      $("[data-detail-payload]", detailEl).textContent = span.payload;
    }

    /* Filters */
    $$("[data-filter]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        activeFilter = btn.getAttribute("data-filter");
        $$("[data-filter]").forEach(function (b) {
          var on = b === btn;
          b.classList.toggle("is-active", on);
          b.setAttribute("aria-pressed", String(on));
        });
        buildRows();
      });
    });

    /* Counts, computed from data so the UI cannot drift from reality */
    var counts = { all: SPANS.length, llm: 0, tool: 0, eval: 0, error: 0 };
    SPANS.forEach(function (s) {
      if (s.type === "llm" || s.type === "tool" || s.type === "eval") counts[s.type]++;
      if (s.status === "error") counts.error++;
    });
    $$("[data-count-key]").forEach(function (el) {
      var key = el.getAttribute("data-count-key");
      if (key in counts) el.textContent = String(counts[key]);
    });

    /* Search */
    var searchInput = $("#span-search");
    if (searchInput) {
      var debounce;
      searchInput.addEventListener("input", function () {
        clearTimeout(debounce);
        debounce = setTimeout(function () {
          query = searchInput.value.trim().toLowerCase();
          buildRows();
        }, 90);
      });
    }

    var resetBtn = $("[data-reset-filters]");
    if (resetBtn) {
      resetBtn.addEventListener("click", function () {
        query = "";
        if (searchInput) searchInput.value = "";
        activeFilter = "all";
        $$("[data-filter]").forEach(function (b) {
          var on = b.getAttribute("data-filter") === "all";
          b.classList.toggle("is-active", on);
          b.setAttribute("aria-pressed", String(on));
        });
        buildRows();
      });
    }

    /* Keyboard: "/" focuses search, arrows move selection */
    document.addEventListener("keydown", function (e) {
      var tag = (document.activeElement && document.activeElement.tagName) || "";
      var typing = tag === "INPUT" || tag === "TEXTAREA";

      if (e.key === "/" && !typing) {
        if (searchInput) {
          e.preventDefault();
          searchInput.focus();
          searchInput.select();
        }
        return;
      }
      if (e.key === "Escape" && document.activeElement === searchInput) {
        searchInput.blur();
        return;
      }
      if (typing) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      if (!visible.length) return;

      var idx = visible.map(function (s) { return s.id; }).indexOf(selectedId);
      if (idx === -1) idx = 0;
      var next = e.key === "ArrowDown" ? Math.min(idx + 1, visible.length - 1) : Math.max(idx - 1, 0);
      e.preventDefault();
      select(visible[next].id, true);
    });

    buildRows();
    select(selectedId, false);
  }
})();
