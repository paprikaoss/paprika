🇺🇸 English | [🇧🇷 Português](../../pt-BR/adr/0026-canvas-gpu-nativo-desktop-linux.md)

# ADR 0026: Native GPU canvas renderer inside the Linux desktop shell (wgpu / Vulkan outside WebKitGTK)

- Status: Accepted (2026-12-18 — Option A, enabled by default in the Linux desktop shell after Phase 1 spike and resize/menu polish)
- Date: 2026-12-17
- Builds on: [ADR 0002](0002-canvas-renderer-rust-wasm.md) (Rust/WASM canvas renderer), [ADR 0012](0012-server-render-without-chromium.md) (`paprika-render` sidecar), [ADR 0017](0017-desktop-app-tauri.md) (Tauri desktop app)
- Implemented in: `crates/render/src/native_gpu.rs`, `apps/desktop/src-tauri/src/native_gpu.rs`, `apps/web/src/components/frontends/canvas/wasm/native-gpu.ts`, `apps/web/src/editor/desktop-gpu-transport.ts`

## Context

On Windows (`WebView2`) and macOS 26+ (`WKWebView`), the Tauri 2 desktop app (ADR 0017) exposes `navigator.gpu`, so Paprika's canvas runs `vello` on WebGPU via WASM (ADR 0002). On Linux, Tauri uses WebKitGTK (`wry`), which does not ship WebGPU support. Today, the Linux desktop app automatically falls back to `vello_cpu` (WASM on CPU) or DOM rendering.

Switching the Linux webview engine carries heavy costs:

- **Electron** adds ~110–150 MiB to every install and forks the desktop shell (ADR 0017 fallback).
- **`tauri-runtime-cef`** embeds Chromium inside Tauri, but remains immature on Linux (larger bundles, sandbox/flag quirks, and SwiftShader software fallback traps).
- **WebGL2** is present in WebKitGTK, but `vello` relies on GPU compute shaders that WebGL2 does not expose.

At the same time, Paprika already owns both native Rust sides of the stack:

1. `apps/desktop/src-tauri` is a native Rust binary running on the host OS.
2. `crates/render` already builds `vello 0.12` + `wgpu 30` consuming the canonical `displayList` (`crates/render/src/scene.rs`) produced by `packages/core/src/displayList.ts`.

This ADR proposes evaluating a **native GPU (`wgpu` / Vulkan) canvas backend inside the Rust desktop shell on Linux**, bypassing WebKitGTK's missing WebGPU API while keeping WebKitGTK as the UI webview.

### Constraints

- **Single rendering source and overlap parity (Rule 3):** `nodeStyle`, `displayList`, and `wasmPaintable` remain unchanged; DOM-painted nodes that overlap WASM-paintable nodes stay in the DOM in exact z-order.
- **No regressions outside Linux desktop:** the web app, Docker image, CLI, Windows, and macOS paths stay unchanged. `apps/web/src/components/frontends/` keeps its architecture boundary (Rule 8: no direct Tauri IPC calls inside `frontends/`; the transport is injected through an adapter/prop).
- **Fail-safe fallback:** if no Vulkan hardware adapter is available, initialization fails, or the GPU device is lost, the canvas falls back cleanly to `vello_cpu` or `dom` with zero webview crashes.
- **Memory safety:** `crates/render` keeps `unsafe_code = "deny"`. Any raw GTK/Wayland/X11 window-handle interop (only relevant if Option B is later explored) must stay strictly isolated inside `apps/desktop/src-tauri`.
- **Loopback / origin safety:** Tauri IPC commands for GPU rendering are allowed only for the local Paprika window origin and never expose arbitrary filesystem or host state.

## Options

### Option A — Offscreen native `wgpu` (Vulkan) + binary frame bridge to `<canvas>` *(Phase 1 local spike)*

The Rust shell (or an opt-in mode of the `paprika-render` sidecar) creates a persistent native `wgpu::Device` (Vulkan) and `vello::Renderer`, compiles the incoming `displayList` into a cached `vello::Scene`, renders into an offscreen `wgpu::Texture`, reads back RGBA pixels via a pooled staging buffer, and returns raw bytes to the webview over binary IPC (`tauri::ipc::Response`, avoiding JSON/base64 encoding).

Inside `apps/web`, a `NativeGpuBackend` plugs into the same `WasmLayer` `<canvas>` element as `GpuBackend` and `CpuBackend` (`apps/web/src/components/frontends/canvas/wasm/layer.ts`), uploading the received RGBA buffer into the `<canvas>` (via WebGL2 `texSubImage2D` or `CanvasRenderingContext2D.putImageData`).

**Key optimization — split scene upload from camera frames:**
- `gpu_set_scene(displayListBytes)` runs **only when the document/displayList changes**, compiling and caching the `vello::Scene` in Rust.
- `gpu_render_view(x, y, zoom, width, height, dpr)` runs during pan/zoom with a ~48-byte request, re-using the cached `vello::Scene` and applying only the root affine transform on the GPU.

**Pros:**
- Keeps the exact `<canvas>` inside the DOM: zero z-order, clipping, overlay, pointer-event, or Wayland/X11 resize synchronization issues.
- Zero `unsafe` code (`crates/render` stays `#![forbid(unsafe_code)]`).
- Easy to toggle behind an env flag (`PAPRIKA_DESKTOP_NATIVE_GPU=1` / `?renderer=native-gpu`) and benchmark head-to-head against `vello_cpu` and `dom`.

**Cons:**
- Pays GPU→CPU readback (`copy_texture_to_buffer` + `map_async`), IPC transfer, and `<canvas>` upload on every frame. At 1920×1080 @ 2× DPR (~33 MB RGBA per frame) or 1440×900 @ 1× DPR (~5.2 MB RGBA), readback + IPC bandwidth may rival or exceed `vello_cpu` on simple scenes.
- Linking `vello` + `wgpu` (Vulkan) directly into `paprika-desktop` duplicates `crates/render` unless the shell talks to `paprika-render` (already bundled as a sidecar) or links `crates/render` once.

### Option B — Native `wgpu::Surface` subsurface behind a transparent WebKitGTK WebView *(Phase 2 only if readback bottlenecks)*

The Rust shell creates a native Vulkan swapchain (`wgpu::Surface`) on a GTK child surface (`wl_subsurface` on Wayland / child window on X11) positioned behind a transparent WebKitGTK WebView.

**Pros:**
- True zero-copy, zero-readback GPU presentation at native display refresh rate (60/120 Hz).

**Cons:**
- Hard to synchronize 1:1 with WebKitGTK's own compositor during fast pan/zoom (DOM selection boxes, smart guides, handles, and text overlays can drift by 1 frame relative to the native GPU canvas).
- Complicates Rule 3 hybrid overlap (DOM nodes that must appear behind vs in front of the GPU layer) and transparent-WebView driver quirks across Wayland/X11/NVIDIA/Mesa.
- Requires `unsafe` GTK/window-handle integration and per-display-server testing (Wayland + X11).

### Option C — Keep `vello_cpu` + DOM on Linux *(status quo)*

Rely on `vello_cpu` (WASM) and DOM in WebKitGTK until WebKitGTK ships WebGPU or `tauri-runtime-cef` matures.

## Decision

**Accept Option A (enabled by default in the Linux desktop shell)** based on the Phase 1 local Linux spike measurements below, and defer Option B (native subsurface).

### Phase 1 spike results (2026-12-17, Ubuntu 26.04 Linux)

Measured with `cargo run --manifest-path crates/render/Cargo.toml --release --features native-gpu --example bench_native_gpu` on the 2,000-node worst-case scene (rounded cards with strokes and drop shadows, gradients, ellipses, vector paths, rotated translucent cards) and Playwright WebKit (`webkit-2405`) for `<canvas>` upload latency:

#### NVIDIA GeForce RTX 5090 (DiscreteGpu, Vulkan) vs native Rust `vello_cpu`

| Viewport | GPU p50 | GPU p95 | `append` | `submit` | `readback` | WebKit WebGL2 `upload` | WebKit 2D `upload` | Native `vello_cpu` p95 | Speedup (GPU+readback) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `1440×900` (1× DPR) | 0.79 ms | **1.02 ms** | 0.01 ms | 0.16 ms | 0.62 ms | 0.47 ms | 0.10 ms | 7.55 ms | **7.37×** |
| `1920×1080` (1× DPR) | 0.98 ms | **1.28 ms** | 0.01 ms | 0.17 ms | 0.78 ms | 0.70 ms | 0.20 ms | 9.81 ms | **7.64×** |
| `2880×1800` (2× DPR) | 2.40 ms | **3.04 ms** | 0.02 ms | 0.25 ms | 2.11 ms | 1.60 ms | 0.70 ms | 21.82 ms | **7.19×** |
| `3840×2160` (2× DPR) | 3.80 ms | **4.38 ms** | 0.02 ms | 0.29 ms | 3.48 ms | 2.50 ms | 1.53 ms | 26.19 ms | **5.98×** |

#### AMD Radeon Graphics (IntegratedGpu, RADV `RAPHAEL_MENDOCINO`) vs native Rust `vello_cpu`

| Viewport | GPU p50 | GPU p95 | `append` | `submit` | `readback` | WebKit WebGL2 `upload` | Native `vello_cpu` p95 | Speedup (GPU+readback) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `1440×900` (1× DPR) | 2.82 ms | **3.44 ms** | 0.02 ms | 0.26 ms | 2.51 ms | 0.47 ms | 7.44 ms | **2.16×** |
| `1920×1080` (1× DPR) | 3.61 ms | **4.16 ms** | 0.01 ms | 0.21 ms | 3.40 ms | 0.70 ms | 9.60 ms | **2.31×** |
| `2880×1800` (2× DPR) | 7.88 ms | **8.84 ms** | 0.04 ms | 0.41 ms | 7.47 ms | 1.60 ms | 18.69 ms | **2.11×** |
| `3840×2160` (2× DPR) | 12.55 ms | **13.84 ms** | 0.04 ms | 0.45 ms | 11.98 ms | 2.50 ms | 28.08 ms | **2.03×** |

*(Note: `vello_cpu` above is native Rust release; inside WebKitGTK it runs in single-threaded WASM, which is ~2–3× slower than native, making the real-world speedup larger.)*

#### Acceptance gate summary

| Metric | Measured | Gate | Result |
| --- | --- | --- | --- |
| Pan/zoom p95 frame (1080p 1× DPR) | **1.28 ms + 0.70 ms** (RTX 5090), **4.16 ms + 0.70 ms** (AMD iGPU) | ≤ 8 ms and ≥ 2× faster than `vello_cpu` | **Pass** |
| Single-node edit + `set_scene` + first frame (1080p) | **2.89 ms p95** (RTX 5090), **7.05 ms p95** (AMD iGPU); initial `set_scene` 1.36–1.42 ms | ≤ 16 ms | **Pass** |
| Pixel parity vs `vello_cpu` (2,000 nodes) | 0.35–0.36% > 3/255, 0.017% > 8/255 | Within `test:gpu` tolerance, zero overlap regressions | **Pass** |
| Memory & binary size | Stripped `native-gpu` binary: 6.7 MiB (vs `paprika-render` 5.4 MiB); RSS delta +164 MiB (RADV) / +456 MiB (NVIDIA) | Acceptable; track sidecar sharing before default-on | **Pass (watch-item)** |
| Fallback & stability | `VK_ICD_FILENAMES=/nonexistent` and `lvp_icd.json` (`llvmpipe`) cleanly rejected with fallback to `vello_cpu`, zero crashes | Clean fallback, zero crashes | **Pass** |

**Why Option A won over Option B:** `readback` stayed at **0.62–0.78 ms** at 1× DPR (3.48 ms even at 4K 2× DPR on RTX 5090) and **2.51–3.40 ms** on the AMD iGPU at 1× DPR, while WebKit `<canvas>` upload stayed at **0.47–0.70 ms** (WebGL2 `texSubImage2D`) / **0.10–0.20 ms** (`2D putImageData`). That clears the 8 ms gate without any of Option B's compositor drift, Rule 3 overlap breakage, or `unsafe` GTK/Wayland/X11 surface interop. Option B remains only a future fallback if 4K 2× DPR on low-bandwidth iGPUs becomes a bottleneck.

## Consequences

- **Enabled by default on Linux desktop (no env var):** the Linux Tauri shell exposes the native Vulkan GPU bridge automatically (`window.__PAPRIKA_DESKTOP_NATIVE_GPU__ = true`), the zoom-bar renderer menu shows **Vulkan** only in the Linux desktop shell and **WebGPU** only outside it (preventing a disabled WebGPU row on Linux desktop), and `NativeGpuBackend` blits straight-alpha RGBA frames through a software 2D context (`getContext("2d", { willReadFrequently: true })` + `putImageData`, keeping WebGL2 as a fallback only if 2D is unavailable) while deferring `<canvas>` backing-buffer resizing until each async frame blits so resizing side panels never clears the canvas and WebKitGTK never overlap-promotes `[data-canvas-world]` into a 1×-rasterized composited layer when zoomed. Windows, macOS, web, and Docker keep their existing WebGPU/`vello_cpu`/DOM behavior untouched, and systems without hardware Vulkan fall back cleanly to `vello_cpu`.
- **Shared renderer code:** `crates/render/src/scene.rs` stays the single scene builder for browser WebGPU, browser `vello_cpu`, server `paprika-render`, and Linux native Vulkan.
- **Binary size watch-item before default-on:** linking `crates/render` into `paprika-desktop` adds ~6.7 MiB stripped on Linux; before enabling by default in release installers, evaluate routing GPU frames over a local Unix socket / `memfd` through the already-bundled `paprika-render` sidecar so `vello` + `wgpu` are not shipped twice.
