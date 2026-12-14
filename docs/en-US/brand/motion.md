# Motion and micro-interactions

🇺🇸 English | [🇧🇷 Português](../../pt-BR/movimento.md)

Paprika is a direct-manipulation precision tool shared by humans and AI agents. Motion clarifies where an overlay came from, which state changed, and where an agent is working — it never delays content ([PAP-A-064](../backlog.md)) and never uses cartoonish bounce.

| Light | Dark |
|---|---|
| ![Motion board — light](../assets/boards/PAP-A-162/01-motion-claro.png) | ![Motion board — dark](../assets/boards/PAP-A-162/01-motion-escuro.png) |

## Principles

1. **Content never waits.** Nodes created by humans or agents appear at `opacity: 1` immediately in both DOM and WASM. Any arrival emphasis lives on the overlay ring, never by hiding the node.
2. **Direct manipulation stays at `0ms`.** Dragging, resizing, rotating, panning, and zooming never interpolate `left`, `top`, `width`, `height`, or camera transforms.
3. **Short, crisp deceleration.** UI transitions stay between `120ms` and `280ms` on a decelerating `cubic-bezier(0.2, 0, 0, 1)` curve — no elastic overshoot.
4. **Zero extra React commits.** Motion in primitives and canvas overlays is pure CSS using `@theme` tokens and `@ui-sdk` state attributes (`data-starting-style`, `data-ending-style`, `data-side`, `data-hot`), keeping panel and editor perf budgets untouched.
5. **Respect `prefers-reduced-motion: reduce`.** Everything non-essential turns off at the root token layer (`0ms`, `scale: 1`, `offset: 0px`) and via `motion-reduce:*` utilities.

## Theme tokens (`apps/web/src/styles.css`)

### Durations

| Token | Value | Reduced motion | Use |
|---|---|---|---|
| `--motion-instant` | `0ms` | `0ms` | Direct drag, resize, zoom, reduced-motion fallback |
| `--motion-fast` | `120ms` | `0ms` | Hover, focus, tooltip, switch, tab colors/panel fade, chevron rotation, canvas hover outline, handle scale & hints |
| `--motion-base` | `160ms` | `0ms` | Popover, menu, select, combobox, segmented control indicator, canvas pin pop-in |
| `--motion-slow` | `220ms` | `0ms` | Dialog & alert dialog, collapsible panel sections, FLIP section reorder, agent build-replay ring |
| `--motion-deliberate` | `280ms` | `0ms` | Toast stack glide, overview → canvas view transition, brand pattern reveal |

### Easings

| Token | Value | Use |
|---|---|---|
| `--motion-ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | Primary entering surfaces and direct-response feedback |
| `--motion-ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | Exiting overlays and dismissals |
| `--motion-ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | In-place morphs: height collapse, FLIP reorder, segmented indicator, toast stack, switch thumb |
| `--motion-ease-linear` | `linear` | Toast countdown progress bar and loading spinners |

### Geometry

| Token | Value | Reduced motion | Use |
|---|---|---|---|
| `--motion-scale-enter` | `0.96` | `1` | Starting/ending scale for popovers, menus, selects, comboboxes, and dialogs |
| `--motion-offset-sm` | `4px` | `0px` | Directional `data-side` nudge on popovers, menus, selects, and comboboxes |
| `--motion-offset-md` | `6px` | `0px` | Vertical settle on dialogs and alert dialogs |

## Transition inventory

### App primitives (`PAP-A-163`)

| Primitive | Properties | Token | Reduced motion |
|---|---|---|---|
| `Popover`, `Menu`, `Select`, `Combobox` | `opacity`, `scale`, `translate` (by `data-side`) | `--motion-base` · `--motion-ease-out` | Instant swap (`transition-none`) |
| `Dialog`, `AlertDialog` | Backdrop `opacity`; surface `opacity`, `scale`, `translateY` | `--motion-slow` · `--motion-ease-out` | Instant swap (`transition-none`) |
| `Tooltip` | `opacity`, `2px` directional `translate` (`data-instant:transition-none`) | `--motion-fast` · `--motion-ease-out` | Instant swap (`transition-none`) |
| `Toast` | Stack `translate`, `scale`, `opacity`, `height` (`data-swiping:transition-none`); linear time bar | `--motion-deliberate` · `--motion-ease-standard` | Opacity-only fade; time bar hidden |
| `PanelSection` & `SectionHeader` | `--collapsible-panel-height` height; single chevron `rotate-90`; FLIP reorder (`useReorderMotion`) | `--motion-slow` / `--motion-fast` · `--motion-ease-standard` | Instant height & order; focus preserved on header |
| `Tabs` & `SegmentedControl` | Tab color & `TabsPanel` fade (`paprika-panel-in`); sliding indicator | `--motion-fast` / `--motion-base` | Instant swap (`transition-none` / `animate-none`) |
| `Switch` | Track background, thumb `translate-x` | `--motion-fast` · `--motion-ease-standard` | Instant swap (`transition-none`) |
| Overview → Canvas | Shared card / clip-path reveal + brand pattern | `--motion-deliberate` · `--motion-ease-out` | Short `150ms` cross-fade, no pattern |

### Canvas micro-interactions (`PAP-A-164`)

| Overlay | Effect | Token | Guard |
|---|---|---|---|
| `BuildReplay` (`[data-build-outline]`) | Subtle arrival ring settle (`paprika-build-ring`) in the agent's tone | `--motion-slow` · `--motion-ease-out` | Node itself renders immediately at `opacity: 1`; disabled under `prefers-reduced-motion` |
| `Pins` & `Pin` | Pop-in (`paprika-pin-in`), hover `1.10x` / active `0.95x`, subtle claimed halo (`paprika-pin-claimed`) | `--motion-base` / `--motion-fast` | Disabled under `prefers-reduced-motion` |
| `HoverOutline` & `SelectionOutline` | Crisp fade-in (`paprika-fade-in`, `paprika-select-in`) on entry only | `--motion-fast` · `--motion-ease-out` | Never transitions `left`/`top`/`width`/`height`; disabled under `prefers-reduced-motion` |
| `SelectionHandles` & `HintLabel` | Corner (`1.25x`) and rotate (`1.15x`) hot scale + fill; rotate arc & hint pill settle (`paprika-hint-in`) | `--motion-fast` · `--motion-ease-out` | Uses independent CSS `translate` so inline `transform` stays untouched; disabled under `prefers-reduced-motion` |

## Regenerating the reference boards

```bash
node docs/en-US/design/draw-motion.mjs --url http://127.0.0.1:4777/mcp --workspace <workspace-id> --png sim
```
