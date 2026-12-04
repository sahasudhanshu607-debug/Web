# Kiln — landing page

A production-ready marketing page for **Kiln**, a (fictional) observability and evals
platform for AI agents. Dark, technical, and precise: a real product surface, not a
template.

Built with **plain HTML, CSS and JavaScript** — no framework, no build step, no runtime
dependencies. Open `index.html` and it works.

```
index.html                 the page (semantic, fully accessible, no placeholders)
assets/css/styles.css      design system + components + responsive rules
assets/js/main.js          progressive-enhancement behavior (~700 lines, vanilla)
assets/fonts/              self-hosted Geist + Geist Mono (SIL OFL 1.1)
assets/img/                favicon, app icon, 1200×630 social card
site.webmanifest           installable metadata
tests/smoke.test.js        38 behavioural + accessibility + integrity checks
```

## Run it

```bash
npm install      # only dev tooling: jsdom + html-validate
npm run dev      # http://localhost:8080
npm run check    # html validation + behavioural test suite
```

## What's actually interactive

Every control is wired to real behavior — there are no decorative buttons.

| Feature | Behavior |
| --- | --- |
| **Trace explorer** | The centerpiece. A captured 11-span agent run rendered as a waterfall. Filter by type (LLM / tools / evals / errors), search spans by name, select a span to inspect its OpenTelemetry attributes and JSON payload, move with `↑`/`↓`, focus search with `/`. Filter counts are computed from the span data, so the UI cannot drift from it. |
| **Copy buttons** | Clipboard API with an `execCommand` fallback and a toast confirmation. |
| **Setup tabs** | Real ARIA tablist: click, `←`/`→`/`↑`/`↓`, `Home`, `End`. |
| **Billing toggle** | Swaps prices and period labels between monthly and annual. |
| **FAQ** | Native `<details>` accordion, one answer at a time. |
| **Mobile menu** | Focus-managed sheet, scroll lock, `Esc` to close, closes on navigation and on resize. |
| **Counters** | Animate once when scrolled into view; markup already contains the final value. |
| **Scroll reveal** | IntersectionObserver-driven, staggered, and fully disabled under `prefers-reduced-motion`. |
| **Nav** | Sticky with a blur-on-scroll state and scroll-spy active links. |

## Design system

Tokens live in `:root` in `styles.css`; change them there and the page re-skins.

| Token | Value | Role |
| --- | --- | --- |
| `--bg` | `#08080a` | near-black canvas |
| `--bg-elev` / `--bg-elev-2` | `#0c0c10` / `#111116` | raised surfaces |
| `--text` / `--text-2` / `--text-3` | `#f4f2ef` / `#a6a5a1` / `#74736f` | three-step warm grey type ramp |
| `--ember` | `#ff6a3d` | the single accent — actions, emphasis, focus |
| `--violet` `--teal` `--mint` `--red` | span-type colors | only inside data visualizations |
| Type | Geist 100–900, Geist Mono | display + interface / data + code |

Rules the page follows:

- **One accent.** Ember is reserved for action and emphasis, never decoration.
- **Warm neutrals over blue-grey.** Canvas is `#08080a`, text is off-white `#f4f2ef`.
- **Data viz has its own palette.** Violet = LLM, teal = tools, green = evals, red = errors,
  consistently across the hero card, bento tiles and the explorer.
- **Motion is functional.** 180–800ms, `cubic-bezier` easing, always reducible to nothing.
- **Type scale is fluid.** `clamp()` throughout; no fixed breakpoint jumps in headings.

## Accessibility

- Semantic landmarks, one `h1`, no heading-level jumps.
- Skip link, visible `:focus-visible` rings on every interactive element.
- Explorer uses native buttons + `aria-current`; tabs implement the ARIA tabs pattern.
- Filter/toggle state exposed via `aria-pressed` / `aria-selected`.
- Decorative SVG is `aria-hidden`; the hero waterfall carries a text description.
- Live regions for the detail panel (`aria-live="polite"`) and the toast (`role="status"`).
- Full `prefers-reduced-motion` support and a no-JavaScript fallback (all content visible).

## Performance

- **No runtime dependencies.** ~22 KB of CSS and JS gzipped combined, zero JS frameworks.
- Fonts are self-hosted, subset to latin, `preloaded`, `font-display: swap`; the variable
  font file is 29 KB and covers every weight used.
- No layout shift from media: images have dimensions, fonts are preloaded, animations use
  `transform`/`opacity` only.
- `content-visibility`-friendly structure; single CSS file, single JS file, `defer`-loaded.

## Tested

Verified in this repository, not assumed:

- `html-validate` — **0 errors** (structure, ARIA misuse, button types, duplicate IDs).
- `tests/smoke.test.js` — **38/38 passing** in jsdom against the real HTML + real JS:
  explorer rendering/filtering/search/detail selection, tabs (including keyboard), pricing
  toggle, FAQ accordion, mobile menu state and scroll lock, copy feedback, anchor
  resolution, button types and accessible names, decorative-SVG handling, asset existence,
  and zero runtime script errors.
- CSS parsed with PostCSS (493 rule blocks); JS checked with `node --check`.
- Every local asset requested over HTTP (200, correct sizes) from the running dev server.

Not covered here: pixel-level rendering across real browsers (the sandbox cannot download
a headless Chromium). Layout is driven by a documented fluid grid with breakpoints at
1080 / 860 / 640 / 400px, and the trace explorer uses CSS grid that collapses to a single
column under 1080px.

## Attribution

- **Geist** and **Geist Mono** © Vercel, licensed under the
  [SIL Open Font License 1.1](assets/fonts/licenses/geist-OFL.txt). Redistributed here as
  latin-subset variable WOFF2 files.
- Design, copy, and code written for this project. "Kiln", its customers and its metrics
  are fictional placeholder content for a demo landing page.

## Notes on process

This repository was empty apart from a stub README. The practices applied here —
token-first design systems, accessible primitive patterns, progressive enhancement,
motion that respects user preference — are drawn from widely used open-source
conventions (shadcn/ui, Radix UI, WAI-ARIA Authoring Practices, Tailwind's design-token
approach). No third-party code was copied in, and no agent-specific skill installers were
run: those formats target other environments and do not apply here.

## License

MIT for the code in this repository.

## Projects in this repository

| Project | Path | URL |
| --- | --- | --- |
| **Kiln** — dark, technical landing page for an AI agent observability platform | `/` | `/index.html` |
| **Find Animals** — illustrated field guide: click any photo for full details, in 10 languages | `find-animals/` | `/find-animals/index.html` |

Each folder has its own README, test suite and dev server instructions.
