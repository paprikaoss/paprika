🇺🇸 English | [🇧🇷 Português](README.pt-BR.md)

# Site (paprikaspice.org)

The landing page and the docs, an [Astro](https://astro.build) project with static output ([ADR 0006](../../docs/en-US/adr/0006-astro-site.md)), published to GitHub Pages by [`.github/workflows/pages.yml`](../../.github/workflows/pages.yml) after changes reach `main`. Pull requests that touch `apps/site`, `scripts/brand` or `packages/core` build it in CI (**Site build**).

```bash
pnpm --filter @paprika/core build
pnpm --filter @paprika/site dev          # http://localhost:4321, with hot reload
pnpm --filter @paprika/site site:build   # astro build + Pagefind index into apps/site/dist
pnpm --filter @paprika/site site:preview
```

| Path | Source |
|---|---|
| `/` and `/pt-BR/` | `design/landing.paprika.json`, a Paprika document drawn over MCP by `scripts/draw-landing.mjs`, rendered by `src/lib/landing.ts` |
| `/downloads/` and `/pt-BR/downloads/` | desktop direct download cards by OS (`src/layouts/Downloads.astro`, data from `src/lib/releases.ts` and root `package.json`, drawn first by `scripts/draw-downloads.mjs`) |
| `/docs/` and `/docs/pt-BR/` | the docs home in `src/components/DocPage.astro` |
| `/docs/*.html` and `/docs/pt-BR/*.html` | the Markdown files listed in `src/docs.config.ts` (`docs/en-US`, `docs/pt-BR`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `server/README*.md`) |

## The landing page is a Paprika document

The page is designed in Paprika itself: four root frames (desktop and mobile, English and Brazilian Portuguese). `src/lib/landing.ts` renders them with `nodeStyle` from `@paprika/core`, the same engine as the canvas, screenshots and export, with these web-only changes:

- the desktop and mobile frames of a language become one page: the two trees are walked side by side, a node present in both is written once with the desktop style in a class and the mobile differences in a `max-width: 760px` media query, and a subtree that differs is written for each width and hidden at the other (so the copy appears once, with a single `h1`); root frames stretch to the viewport width;
- a node named `link:<href>` becomes an `<a href>`, `anchor:<id>` sets its `id`, and `copy:<id>` becomes a button that copies a text;
- an image whose `src` is a document asset (`$name`) is served as a file under `media/` (`src/pages/media/[file].ts`) and loads lazily; an image named `poster:<asset>` shows that asset instead to people who prefer reduced motion (used for the animated demos).

To change the page, edit it on the canvas or rerun the drawing script, then rebuild:

```bash
pnpm --filter @paprika/core build && pnpm go:build
server/bin/paprika serve --db /tmp/landing.db --port 4790
# unlock in http://127.0.0.1:4790, create an editor token in Settings › Agents, then import and draw:
server/bin/paprika import apps/site/design/landing.paprika.json --db /tmp/landing.db --replace
PAPRIKA_MCP=http://127.0.0.1:4790/mcp PAPRIKA_AGENT_TOKEN="ppk_..." pnpm --filter @paprika/site site:draw
# when done, back to the versioned file
server/bin/paprika export --db /tmp/landing.db -o apps/site/design/landing.paprika.json
```

`PAPRIKA_WORKSPACE` and `PAPRIKA_PAGE` draw into another workspace and page without switching the active one. The drawing script also writes the share images (`public/og/en.png` and `public/og/pt-BR.png`, 1200 × 630, from the `og-<lang>` frames).

The hero capture and the four demo loops (animated WebP, each with a still) are recorded from the real app by `scripts/record-landing-media.mjs`: it starts a throwaway server, draws the mock designs over MCP as an agent would and drives the canvas in Playwright. Rerun it when the app's look changes, then draw with `PAPRIKA_MEDIA_DIR` so the new files replace the document's assets (without it, the assets already in the document stay):

```bash
pnpm build                                   # Go binary and the web app
PAPRIKA_MEDIA_DIR=/tmp/landing-media node apps/site/scripts/record-landing-media.mjs
PAPRIKA_MEDIA_DIR=/tmp/landing-media PAPRIKA_MCP=http://127.0.0.1:4790/mcp pnpm --filter @paprika/site site:draw
```

## Docs

Every page in `src/docs.config.ts` becomes an HTML page with the grouped sidebar, a table of contents, previous and next links, a language switch and a light and dark theme. Links between those files point at the generated pages; links to any other repository file open it on GitHub; images are copied under `/assets/`. To add a page, write it in `docs/en-US` and `docs/pt-BR` and add one line to `GROUPS` in `src/docs.config.ts`, at the same position in both languages.

Search is [Pagefind](https://pagefind.app): `site:build` indexes `dist/` after `astro build`, one index per language. It needs the built site, so it does not work under `dev` (use `site:build && site:preview`).

The docs layout was drawn first in Paprika by `scripts/draw-docs.mjs`; the frames are in [`docs/en-US/assets/boards/site`](../../docs/en-US/assets/boards/site).

## Search engines and AI

Every page gets its own title, description, canonical link, `hreflang` pair (plus `x-default`), Open Graph and Twitter tags (share image `public/og/<lang>.png`, 1200×630) and JSON-LD (`WebSite`, `Organization` and `SoftwareApplication` on the landing page, `TechArticle` and `BreadcrumbList` on docs pages), all from `src/components/Head.astro` and `src/lib/seo.ts`. A docs page's description is the first paragraph of its Markdown. Pages marked `"index": false` in `src/docs.json` get `noindex` and stay out of the sitemap.

For AI agents and crawlers the build also writes `llms.txt` and `llms-full.txt` (English) and `pt-BR/llms.txt` and `pt-BR/llms-full.txt`, and a Markdown copy of each docs page next to its HTML (`docs/install.html` → `docs/install.md`), with links made absolute. `robots.txt` allows every crawler, AI crawlers included, and keeps `/pagefind/` out. Inter and JetBrains Mono are served from `/fonts/` (from `@fontsource`), so no request goes to Google Fonts.

## Custom domain

The site is served at `paprikaspice.org`. Because it is deployed by a workflow, the domain is set in the repository's Settings → Pages (a `CNAME` file is ignored for workflow deployments). Set `PAPRIKA_SITE_URL` to build canonical links for another address; page links are relative, so the site also works under a sub-path.
