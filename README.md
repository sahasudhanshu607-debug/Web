# Web

Two finished, tested static websites plus a working full-stack shop app.

| Project | Stack |
| --- | --- |
| **Kiln**, **Find Animals** | Static HTML/CSS/JS — no frameworks, no build step, no runtime dependencies |
| **StockRoom** | Node 22 + Express 5 + SQLite backend with a vanilla-JS single-page app |

| Site | What it is | Live | Code |
| --- | --- | --- | --- |
| **Kiln** | Dark, technical landing page for an AI agent observability platform: span-level traces, cost attribution, evals, pricing, interactive trace explorer | [sahasudhanshu607-debug.github.io/Web](https://sahasudhanshu607-debug.github.io/Web/) | [`index.html`](index.html) · [docs](KILN.md) |
| **Find Animals** | Illustrated field guide. Click any animal photograph to read its name, scientific name, habitat, diet, size, weight, lifespan, range and conservation status — in ten languages, with RTL support | [.../Web/find-animals/](https://sahasudhanshu607-debug.github.io/Web/find-animals/) | [`find-animals/`](find-animals) · [docs](find-animals/README.md) |
| **StockRoom** | Inventory manager and daily sales register for a retail/wholesale shop: products with multiple photos, stock-guarded selling, per-day sales register with edit/cancel, low-stock SMS alerts (MSG91/Twilio, honest delivery logging), stock history, CSV reports, SQLite backups. Runs as its own Node server, so it is not part of the static Pages deployment | `cd inventory && npm start` → [localhost:4000](http://localhost:4000) | [`inventory/`](inventory) · [docs](inventory/README.md) |

## Verification

| Site | HTML validation | Behavioural tests |
| --- | --- | --- |
| Kiln | `html-validate` — 0 errors | 38/38 passing (`npm test`) |
| Find Animals | `html-validate` — 0 errors | 64/64 passing (`cd find-animals && node tests/app.test.js`) |
| StockRoom | — (JSX-free templates, no HTML files to lint) | 44/44 passing (`cd inventory && npm test`) — 20 unit + 24 jsdom end-to-end against a real server, including restart persistence |

Both suites run the real markup and real JavaScript in jsdom and cover interaction,
accessibility, i18n completeness and asset integrity. Every asset was also verified
over HTTP from a local server.

## Layout

```
index.html            Kiln
KILN.md               Kiln documentation
assets/               Kiln css, js, fonts, images
find-animals/         Find Animals (own README, assets and tests)
  index.html
  assets/{css,js,fonts,img}
  tests/app.test.js
inventory/            StockRoom (own README, server, SPA and tests)
  server/             Express 5 API, SQLite schema, services
  public/             SPA shell, design system, pages
  tests/              unit + jsdom end-to-end suites
  scripts/backup.js   CLI backup
vercel.json           hosting config for both sites
.github/workflows/    GitHub Pages deployment
```

## Hosting

Published with GitHub Pages from `main` via `.github/workflows/pages.yml` on every push.

`vercel.json` is also included, so the same repository can be imported into Vercel as a
single project with no build step: `/` serves Kiln and `/find-animals/` serves Find Animals.
On Vercel that project needs the GitHub login connection enabled on the account first.

## Credits

Geist, Geist Mono, Fraunces and Inter Tight are used under the SIL Open Font License 1.1;
licence files sit next to the font files. All wildlife photographs in Find Animals are
original images generated for this project. Written content is original. Code is MIT.
