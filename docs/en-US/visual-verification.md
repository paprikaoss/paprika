# Visual verification

🇺🇸 English | [🇧🇷 Português](../pt-BR/verificacao-visual.md)

Paprika verifies that a rendered app screen matches its approved design board using numeric pixel and contrast checks. The process is adversarial by design: the person or agent that implements a screen does not certify it.

This work corresponds to the **Assisted adversarial verification in the canvas** item in the [backlog](backlog.md). Because an adversarial loop depends on shared scoring rules, the comparator's exact rules are documented here so anyone can review them.

## The loop

1. Start from a reference: an approved frame in a Paprika document, one for each screen in both light and dark modes.
2. A generator updates the app until a screenshot of the live screen reaches at least 95% similarity against the reference across every screen and mode.
3. An independent discriminator repeats the full sequence from scratch (build, reference render, screen capture, and comparison) and fails the round if any of these occur:
   - Any screen or mode scores below the 95% threshold.
   - Someone edited a reference, added a mask without a reason, or modified the comparator to make a screen pass.
   - A screen that passed in the previous round fails in the current round.
   - Colours match pixel-wise, yet text or UI elements are unreadable due to low contrast.
4. The loop runs for at most 3 rounds. If a screen still fails after 3 rounds, a human decides.

## What exists now

- **`server/internal/visualdiff`**: image comparator and WCAG 2.1 contrast helpers. Every metric is returned as a number and every excused pixel is counted, because a bare `PASS` is not evidence.
- **`server/internal/verify` and `paprika verify refs` (PAP-A-150)**: per-screen and per-mode reference manifests (`*.manifest.json`) linking a board (`.paprika.json` or SQLite `db` + `workspace`), `frameId`, `mode` (`light`/`dark`), `width × height`, and reasoned `masks`; renders the reference PNG with `paprika-render` (`--write`), records a canonical `frameHash` (SHA-256 of the frame's transitive node closure, components, tokens, modes, assets, and fonts) and `pngHash` (SHA-256 of the rendered PNG bytes), and checks both (`paprika verify refs <path>` or `--rerender` to re-render from scratch) so any edit to either the board frame or the PNG on disk fails immediately.
- **`packages/e2e/test/verify/` and `pnpm --filter @paprika/e2e capture:screens` (PAP-A-151)**: Playwright screen capture harness that reads the same `*.manifest.json` files, enforces mask validation (rejecting any mask without a written `reason`), opens every screen in both `light` and `dark` modes at the manifest's exact `width × height` and `scale` (with `reducedMotion: "reduce"` and deterministic locale/theme), verifies PNG IHDR pixel dimensions against the reference size, and writes `<screen>.<mode>.capture.png` + `captures.json`.
- **`paprika verify <manifest-or-dir>` discriminator and anti-cheat guard (PAP-A-152)**: independent verification runner (`verify.Run`, `verify.CheckComparatorCanary`, `verify.ComparatorSourceHash`, `verify.AuditContrast`) that redoes reference rendering (`paprika-render`), live screen capture (`capture:screens`), and pixel comparison (`visualdiff.Compare`) from scratch; fails on similarity `< 95%`, cheating (edited board frame hash, edited reference PNG on disk, unreasoned mask, silently removed screen, or modified `visualdiff` comparator), regression against `--previous <report.json>`, and WCAG 2.1 contrast failures (both automatic visible text nodes and explicit manifest `contrast` checks); emits `report.json` and annotated `<screen>.<mode>.diff.png` files in `--out`.
- **Round driver, canvas report overlay, and manual CI job (PAP-A-153)**: `paprika verify loop <manifest-or-dir> [--max-rounds 3] [--generator-cmd <cmd>] [--session <session.json>] [--publish <url>]` (`verify.RunLoop`, `verify.PublishSession`) manages the three-round generator × discriminator budget, chains `--previous` automatically across rounds, stops immediately on pass or cheating, and switches to `needs_human` after 3 failed rounds. `paprika verify publish <session-or-report.json> --url <url>` (or `--publish <url>` on `verify`/`verify loop`) publishes the session and diff/capture PNG blobs to the running Paprika server (`GET`/`POST`/`DELETE /api/verify/report`, `POST /api/verify/decision`, `GET /api/verify/blob/:id`, live `/ws` `verify` frame). In the canvas, each verified frame displays a score badge above the board and a pixel-aligned diff/capture PNG overlay with a bottom legend + opacity control; clicking the header status pill opens the **Visual verification** panel to switch rounds, inspect pixel/contrast diagnostics, and record a human decision (**Approve anyway** / **Request changes**). A manual GitHub Actions workflow ([`.github/workflows/visual-verify.yml`](../../.github/workflows/visual-verify.yml)) runs `paprika verify loop` on demand and uploads `session.json`, `report.json`, and diff images as artifacts.

| Call | Purpose |
| --- | --- |
| `Compare(a, b image.Image, opts)` | Computes the similarity score and pixel counts for two images |
| `CompareFiles(pathA, pathB, opts)` | Runs the same comparison by reading two PNG files from disk (the discriminator path) |
| `Result.WriteDiffPNG(w)` | Writes an annotated diff image so a human can inspect every excused pixel |
| `ContrastRatio`, `MeetsContrast`, `MinContrast` | Computes WCAG 2.1 contrast using the same thresholds the loop enforces |
| `ParseHex` | Parses `#rgb`, `#rgba`, `#rrggbb`, and `#rrggbbaa` colour tokens as written by the board |
| `verify.LoadManifests` / `verify.FrameHash` | Loads and validates `*.manifest.json` files (rejecting unreasoned masks) and fingerprints a frame's canonical closure |
| `verify.RenderReference` / `verify.CheckReference` / `verify.CheckReferenceFresh` | Renders references via `paprika-render` and detects edited board frames or edited PNGs on disk |
| `captureScreens` (`capture:screens`) | Opens every screen in the manifests in Playwright (`light` and `dark`) and saves exact-size capture PNGs + `captures.json` |
| `verify.Run` (`paprika verify`) | Redoes reference, capture, `visualdiff`, WCAG contrast, anti-cheat guard, and previous-round regression check from scratch, writing `report.json` and diff PNGs |
| `verify.RunLoop` (`paprika verify loop`) | Drives up to 3 generator × discriminator rounds (automated via `--generator-cmd` or incremental via `--session`), stopping on pass, cheating, or the 3-round ceiling (`needs_human`) |
| `verify.PublishSession` (`paprika verify publish`) | Uploads a session and its diff/capture PNGs to `/api/verify/report` for live inspection and human decision on the canvas |

`server/internal/visualdiff` only returns the score and pixel counts; the discriminator (`server/internal/verify`) enforces the pass/fail rules and round budget.

## Comparison rules

### Canvas size

The comparison runs on a canvas sized to the larger of the two images (`max(width) × max(height)`). Any area missing from one image is filled with magenta (`#ff00ff`), a colour no real screen produces. That strip counts as different so a capture missing its footer cannot pass. `Result.SizeMismatch` reports how many pixels existed on only one side.

### Colour distance

A pixel counts as different when its perceptual distance exceeds the threshold. Distance is measured in YIQ (the NTSC rotation of RGB, weighted 0.5053 / 0.2926 / 0.1597) because human vision separates brightness from colour much better than it separates RGB channels. Channel-wise RGB distance flags dithering and anti-aliasing as errors while missing hue shifts that people notice.

The distance is squared and normalised so identical colours produce 0 and black against white produces ≈ 0.505.

### Default threshold

The default threshold is 0.1, matching the value used by the maintainer's harness. Calling the comparator with no options uses this default. Passing a threshold of 0 counts every visible difference, which is useful when a test requires two renders to be byte-equal.

Scores are only comparable at the same threshold. Changing the threshold changes the rules, which is why the discriminator re-runs this package itself.

### Anti-aliasing

An edge difference caused by sub-pixel coverage does not indicate a design change, because the same diagonal lands on different pixels depending on sub-pixel placement. A pixel is classified as a blend when its brightness sits strictly between a darker neighbour and a lighter neighbour.

A pixel difference is forgiven when either condition holds:

- Both sides are blends (the edge wobbled).
- The other image has that same colour within one pixel (the edge shifted).

A blend present on only one side, with that colour nowhere nearby, is counted as a difference because a shape appeared or disappeared. `Result.AntiAliased` reports how many pixels were forgiven. Pass `IncludeAntiAliasing` to count those pixels anyway.

### Masks

You can exclude rectangular regions from the comparison, and every mask must include a reason so unexplained skipped areas cannot be used to force a screen to pass.

- Masks with no reason, zero size, or negative coordinates return an error containing the mask's position.
- Overlapping mask areas are excused only once.
- `Result.MaskedPerMask` records the pixel count for each mask, making empty masks visible in the next round.
- Masks cannot cover the entire canvas. A comparison with zero remaining pixels returns an error instead of 1.0.

### Similarity score

Similarity is computed as `1 − DiffPixels / Scored`, where `Scored = Compared − Masked`.

The score is always reported alongside `Masked` and `AntiAliased`. A 97% score with half the canvas masked means something very different from 97% with no masks, and keeping those counts next to the score shows which case occurred.

### Diff image and result fields

`Result.WriteDiffPNG` dims the reference image to 40% so annotations stay legible on top of it, and marks pixels by category:

- Red: counted difference
- Yellow: forgiven anti-aliased pixel
- Blue: masked pixel
- Magenta: area present in only one image

The comparison returns a `Result` with these fields:

| Field | Meaning |
| --- | --- |
| `width`, `height`, `compared` | Canvas dimensions and total pixel count |
| `masked`, `maskedPerMask`, `scored` | Excused pixels in total, per mask, and the pixels that decided the score |
| `diffPixels`, `antiAliased`, `sizeMismatch` | Counted differences, forgiven blends, and one-sided canvas area |
| `similarity` | `1 − diffPixels/scored`, in 0..1 |
| `maxDelta` | Worst single pixel difference, on the same 0..1 scale as the threshold |

## Contrast

A screen can reach 99% pixel similarity and still ship a label nobody can read. The contrast helpers follow WCAG 2.1: relative luminance from linearised sRGB, using the ratio `(L1 + 0.05) / (L2 + 0.05)`.

| Element type | AA minimum | AAA minimum |
| --- | --- | --- |
| Body text | 4.5 | 7 |
| Large text (18 px bold or 24 px) | 3 | 4.5 |
| Meaningful UI parts (icons, borders separating two areas) | 3 | — |

Meaningful UI parts share the large-text threshold, so the loop reuses that check for them. Translucent colours are composited over their background before contrast is calculated, because that is the colour the screen paints.

## Cost

One comparison of two 1440×900 PNGs on an AMD Ryzen 9 9950X3D (Go benchmark, `-benchtime 10x`):

```
BenchmarkCompareIdentical1440x900        12.5 ms/op   16.9 MB/op    6 allocs/op
BenchmarkCompareEdited1440x900           15.3 ms/op   16.9 MB/op    6 allocs/op
BenchmarkCompareEditedWithMasks1440x900  13.7 ms/op   16.9 MB/op    7 allocs/op
BenchmarkCompareFiles1440x900            21.6 ms/op   27.3 MB/op   56 allocs/op
```

Reading the PNG files takes about 9 ms of that time. Across a full loop (several screens, two modes, and three rounds run twice, once by the generator and once by the discriminator), comparison takes only a couple of seconds. Most of the runtime goes to building the app and capturing screenshots.

## Changing this package

The comparison technique (YIQ distance with an edge-blend filter) was popularised by pixelmatch under the ISC licence. This package is an independent implementation and copies no code from pixelmatch.

If a pull request changes any comparison rule (the threshold, the blend test, what a mask may cover, or the similarity denominator), call it out in the pull request description because it shifts every past and future score.

## Visual diff between document versions in CI (`paprika diff`)

To compare two versions of a Paprika document in CI without running a browser, use `paprika diff`:

```bash
# Compare two .paprika.json files
paprika diff base.paprika.json head.paprika.json --out visual-diff/ --min-similarity 0.99

# Compare a tracked board against a Git base branch and write a GitHub Actions job summary
paprika diff --git origin/main design/landing.paprika.json \
  --mode light,dark \
  --out visual-diff/ \
  --markdown "$GITHUB_STEP_SUMMARY"

# Compare two revisions directly from SQLite workspace history
paprika diff --db paprika.db --from -1 --to current --json
```

`paprika diff` renders every frame/page across both versions with `paprika-render` (falling back automatically to the pure-Go SVG rasterizer when the sidecar is absent, configurable via `--renderer auto|sidecar|pure-go`), compares them with `visualdiff`, writes `report.json`, `summary.md`, and base/head/diff PNGs into `--out`, and exits `0` on pass, `1` on visual regression, or `2` on usage error. Use `--fail-on-added-removed` to also fail when frames are added or removed.
