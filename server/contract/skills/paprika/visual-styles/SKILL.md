---
name: visual-styles
description: Named visual style recipes for Paprika (Flat, Minimalism, Dark mode, Neubrutalism, Glassmorphism, Neumorphism, Claymorphism, Material, Aurora, Bento grid, Skeuomorphism).
---

# Paprika Visual Style Recipes

One recipe per named look, built only from native Paprika node fields. Treat values as starting points: pull palette and type scale from workspace tokens when present. For Brazilian Portuguese recipes, read `references/pt-BR.md`.

## General Rules

- Draw the backdrop first: Glassmorphism, Neumorphism, Claymorphism, and Aurora depend on what sits behind the card.
- Shadow lists paint top-first (up to 8 entries; `inner: true` draws inset shadows).
- Decorative hairlines on non-interactive cards trip `non-text-contrast`: set `lintIgnore: ["non-text-contrast"]` on decorative cards, never on buttons or inputs (which must reach 3:1).
- Shapes bleeding intentionally out of a clipping frame (glows, blobs behind glass) take `lintIgnore: ["overflow"]`.
- Extract repeated cards/buttons into a component so every copy shares the recipe.

## Recipes

- **Flat**: Solid fills, no shadow/gradient, `radius` 0–8, optional 1px darker stroke. Hierarchy via weight (700 titles, 400 body).
- **Minimalism**: Neutral `#fafafa` canvas, `#ffffff` cards (`radius: 12`, 1px `#e5e7eb` stroke + `lintIgnore: ["non-text-contrast"]`), generous `padding` 24–48 and `gap` 16–32, body `#52525b` or darker.
- **Dark mode**: Define dark tokens with `set_tokens {mode: "dark"}` and set `mode: "dark"` on the frame. Base `#0f1115`, elevated surfaces `#171a21`/`#1b1f27`/`#232833`, text `#e6e8ee`, secondary `#a1a7b3`, desaturated accents, 1px `rgba(255,255,255,0.08)` edge strokes.
- **Neubrutalism**: Saturated flat fills (`#ffde59`, `#ff6b6b`, `#a3e635`) on `#fff4e0`, 3px `#000000` stroke, hard shadow `{x: 6, y: 6, blur: 0, spread: 0, color: "#000000"}`, heavy 700–900 type, margin inside `clip: true` parents so offset shadows are not clipped.
- **Glassmorphism**: Colorful gradient backdrop (`type: "linear", angle: 135`) + shapes behind card; card `fill: "rgba(255,255,255,0.18)"`, `backdropFilter: {blur: 18, saturate: 1.6}`, `stroke: {color: "rgba(255,255,255,0.4)", width: 1}`, `radius: 16–24`, soft drop shadow. Verify contrast over the busiest backdrop area.
- **Neumorphism**: Shared card + backdrop fill (`#e0e5ec`), dual shadow pair `[{-8,-8,16,"#ffffff"}, {8,8,16,"#a3b1c6"}]` (stored as shadow tokens; `inner: true` for pressed controls), `radius: 16–24`, body `#4b5563` or darker, visible 3:1 edge or accent fill on interactive controls.
- **Claymorphism**: Pastel fills (`#a5b4fc`, `#f9a8d4`) on `#fde7f1`, `radius: 24–40`, three shadows (colored outer drop + light top-left inner highlight + dark bottom-right inner shade), dark same-hue text (`#1e1b4b`).
- **Material**: `#f5f5f5` backdrop, white surfaces, `radius: 12` cards / `20` pills, 8px spacing grid, tokenized elevation shadow pairs (`$elev.1`, `$elev.2`), text `#1d1b20` / `#49454f`.
- **Aurora**: Dark `#0b1026` clipping frame with 2–4 large blurred ellipses (`filter: {blur: 60..120}`, `opacity: 0.6..0.9`, `lintIgnore: ["overflow"]`) behind translucent dark or glass cards.
- **Bento grid**: `layout: {mode: "grid", columns: ["1fr","1fr","1fr","1fr"], gap: 12..16, padding: 12..16}`, `width`/`height: "fill"` tiles with `gridColumn`/`gridRow` spans summing to column count, at most two accent tiles.
- **Skeuomorphism / Spatial UI**: Approximate materials with subtle linear gradients + inner highlight + outer shadow; spatial panels use glassmorphism with deeper soft shadows (`{y: 24, blur: 64}`).
