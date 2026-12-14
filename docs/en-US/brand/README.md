# Paprika brand · Trio Pixel

[Português](../../pt-BR/marca.md)

The Trio Pixel identity was chosen on 2026-11-25 from six concept directions (boards in [`docs/en-US/assets/boards/brand-trio-pixel`](../assets/boards/brand-trio-pixel)). It mixes Trio (the red, yellow, and green peppers) with Pixel (the pepper as the canvas sees it: a grid, already selected).

| Light | Dark |
|---|---|
| ![Light board](../assets/boards/brand-trio-pixel/01-light.png) | ![Dark board](../assets/boards/brand-trio-pixel/02-dark.png) |

## Symbol

A 5×6 grid of rounded cells forms the pepper: a yellow column on the left, red in the middle, and green on the right, plus one highlight cell, a dark-green stem, and three bottom lobes (one per color). At 32 px and up, a cyan selection frame with four handles surrounds it. Below 32 px, use `favicon.svg`, which drops the frame.

## Wordmark

The wordmark draws `paprika` in monoline geometric lowercase paths, with no font dependency. It uses round caps, an x-height of 100, and a stroke width of 24. The dot of the i is a yellow rounded square (corner radius a third of its side), shaped like a selection handle and raised clear of the stem.

## Lockup

Symbol and wordmark sit side by side at the symbol's height, with the wordmark's x-height centered vertically. One grid cell (13 of the symbol's 100 units) separates the symbol's box from the wordmark, so the selection handles never crowd the `p`.

## Tagline

Use "Throw in a little spice" in English and "Jogue um pouco de tempero" in Portuguese, in sentence case with no final period.

- Use the English line in main communication: site, README, cover, and social posts.
- In material written entirely in Portuguese, use the Portuguese line instead of the English one.
- Show both lines together only in reference material, such as the guide cover.
- Never rephrase it or translate it freely.
- Next to the lockup, place the tagline below the wordmark, aligned with its start and outside the clear space.

## Palette

| Role | Light | Dark |
|---|---|---|
| red | `#E23B2E` | `#EE4A35` |
| yellow | `#F4B41A` | `#FFC233` |
| green | `#2E8B4A` | `#3FA75B` |
| stem | `#1F5E33` | `#4F9A5A` |
| selection | `#1FA3B5` | `#4CC7D8` |
| background | `#FBF4E6` | `#141827` |
| tile | `#FFFFFF` | `#1E2336` |
| ink | `#2A1A14` | `#EEF0F7` |

The dark selection cyan and background are the app's current "Estúdio noturno" tokens, so this brand leaves the UI theme unchanged. Applying the light palette to the app is left for the interface redesign.

## Files

| File | Use |
|---|---|
| `icon.svg` / `icon-light.svg` | App icon, README, 32 px and up |
| `favicon.svg` | Favicon and the 22 px header logo (app and site) |
| `wordmark.svg` / `wordmark-light.svg` | Wordmark alone |
| `lockup.svg` / `lockup-light.svg` | Symbol + wordmark |

### Generating the assets

All SVGs come from a single geometry in [`scripts/brand/trio-pixel.mjs`](../../../scripts/brand/trio-pixel.mjs). To regenerate them, run:

```bash
node scripts/brand/trio-pixel-svg.mjs
```

The script also copies `favicon.svg` to `apps/web/public/icon.svg`.

[`scripts/brand/draw-concepts.mjs`](../../../scripts/brand/draw-concepts.mjs) draws the concept boards in Paprika. The `proposta-*.png` files are the earlier proposals.

## Motion

Motion tokens (`--motion-*`), transition inventory, canvas micro-interactions, and the `prefers-reduced-motion` policy live in [Motion and micro-interactions](motion.md).
