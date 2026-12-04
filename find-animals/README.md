# Find Animals

**Live:** [https://sahasudhanshu607-debug.github.io/Web/find-animals/](https://sahasudhanshu607-debug.github.io/Web/find-animals/)

An illustrated field guide on the web. **Click any animal photograph** and you get its full
identity: name, scientific name, what it is also called, where it lives, what it eats, how big
it grows, how heavy it gets, how fast it moves, how long it lives — plus field notes,
conservation status and related species.

**Ten species × ten languages.** The interface *and* the animal content switch language
together: English, हिन्दी, Español, Français, Deutsch, 日本語, 中文, العربية (right-to-left),
Русский, বাংলা. The language is remembered between visits.

Plain HTML, CSS and JavaScript. No framework, no build step, no runtime dependencies.

```
find-animals/
├── index.html                 the page
├── assets/css/styles.css      design system + layout + dialog + RTL
├── assets/js/i18n.js          63 interface strings × 10 languages
├── assets/js/data.js          10 species × 10 languages (100 full entries)
├── assets/js/app.js           rendering, search, filters, dialog, i18n runtime
├── assets/fonts/              Fraunces, Inter Tight, Geist (SIL OFL 1.1)
├── assets/img/animals/        two sizes per animal (card 620px, full 1100px)
└── tests/app.test.js          64 behavioural checks
```

## Run it

```bash
cd find-animals
npm install     # dev tooling only: jsdom + html-validate
npm run dev     # http://localhost:8090
npm run check   # HTML validation + 64 behavioural tests
```

## What works

| Feature | Behaviour |
| --- | --- |
| **Click a photo** | Opens a full detail panel: large photograph, name, scientific name, 8 fact rows, 3 field notes, conservation status and 3 related species. |
| **Detail navigation** | `←` / `→` step through species, `Esc` closes, focus is trapped inside the panel and returned to the card you came from. Prev/next buttons do the same. Deep links work: `index.html#tiger` opens straight to the tiger. |
| **Language switcher** | Ten languages. Swaps every interface string, every animal name and every fact. Sets `<html lang>` and `dir="rtl"` for Arabic. Remembers your choice in `localStorage`. |
| **Search** | Type-ahead across **all languages at once** — typing `शेर`, `tigre` or `panthera` all find the tiger. It also matches habitat, diet and range. `/` focuses the field. |
| **Filters & sort** | Class chips with live counts; sort by curated order, name A–Z (locale-aware) or class. |
| **Empty state** | Echoes your query, offers a one-click reset, and suggests what to try instead. |
| **A11y** | Skip link, labelled cards, `aria-haspopup="dialog"`, focus trap, `aria-live` result count, visible focus rings, `prefers-reduced-motion`, full keyboard operation. |

## Data

Every entry is written per language — not machine-translated at runtime. Each of the 100
entries (10 species × 10 languages) carries its own name, habitat, diet, size, weight,
lifespan, speed, range, introduction and three field notes.

Figures follow IUCN Red List assessments and standard reference works (WWF, Smithsonian,
African Wildlife Foundation species sheets) and describe typical adults. The interface has
no network calls: everything ships with the page, so it works offline and needs no API key.

Species: lion, tiger, African elephant, snow leopard, mountain gorilla, grey wolf, polar
bear, giant panda, giraffe, red panda.

## Design

An editorial natural-history system rather than a generic card grid:

- **Paper and ink**, not white and grey: `#f4efe6` canvas, `#171a15` text, moss `#2e5339` as the only strong accent.
- **Fraunces** for display (a warm variable serif, used with its optical-size axis), **Inter Tight** for interface, **Geist** for micro-labels.
- Cards behave like plates in a field guide: full-bleed photograph, hairline border, serif name, italic Latin binomial.
- Conservation status uses a consistent four-tone scale (CR/EN/VU/NT) on cards and in the detail panel.
- Real RTL support, not a mirrored afterthought.

## Tested, not assumed

Run `npm run check`:

- **html-validate: 0 errors** (structure, ARIA, button types, empty headings, required attributes).
- **64/64 behavioural checks** in jsdom against the real HTML and real JS, including:
  10 languages × 10 species completeness, every photo file present, click-to-open details,
  all 8 fact rows, field notes, conservation text, related species, arrow-key navigation,
  `Esc` close + focus restoration, search by common name / habitat / scientific name /
  a Hindi term, empty state and reset, language menu, `<html lang>` and `dir` switching,
  all ten languages rendering all ten names with no blanks, dialog content following
  language, A–Z sorting, button types, accessible names, alt attributes, anchor and asset
  integrity, and zero runtime errors.
- Every asset verified over HTTP from a running server (`200`, correct byte counts).

**Not covered:** pixel-level rendering in real browsers — this sandbox cannot download a
headless Chromium. Layout is a documented fluid grid with breakpoints at 1080/880/720/480px;
the detail panel becomes a full-height sheet below 880px.

## Attribution

- Photographs are **original images generated for this project**; no stock licensing applies.
- **Fraunces** © Undercase Type, **Inter Tight** © The Inter Project, **Geist** © Vercel —
  all under the [SIL Open Font License 1.1](assets/fonts/LICENSE-fraunces-OFL.txt); licence
  files are included alongside the fonts.
- Conservation categories follow the IUCN Red List framework.

## Honest limits

- The collection holds **ten** species, not "every animal". The architecture is
  data-driven: add an object to `FA_DATA` and a photograph, and it appears in the grid,
  search, filters and related-species lists automatically.
- Content is accurate for typical adults and simplified for a general audience; it is a
  field guide summary, not a species monograph.
- Only the interface chrome and animal content are localized. Scientific names and IUCN
  category names stay in their standard Latin/English form, which is correct practice.

MIT for the code.
