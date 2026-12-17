🇺🇸 English | [🇧🇷 Português](../../pt-BR/adr/0026-canvas-gpu-nativo-desktop-linux.md)

# ADR 0026: Native GPU canvas renderer inside the Linux desktop shell (wgpu / Vulkan outside WebKitGTK)

- Status: Proposed (2026-12-17 — local Linux spike)
- Date: 2026-12-17
- Builds on: [ADR 0002](0002-canvas-renderer-rust-wasm.md) (Rust/WASM canvas renderer), [ADR 0012](0012-server-render-without-chromium.md) (`paprika-render` sidecar), [ADR 0017](0017-desktop-app-tauri.md) (Tauri desktop app)
- Code touched by a spike: `crates/render/`, `apps/desktop/src-tauri/`, `apps/web/src/components/frontends/canvas/wasm/`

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

## Proposed decision (local experiment first)

Start with a **time-boxed local Linux spike of Option A** on the maintainer's machine before committing to either Option A, Option B, or keeping Option C.

### Phase 1 spike scope

1. **`crates/render` (`native-gpu` feature):**
   - Enable native `wgpu` backend (`vulkan`) behind a `#[cfg(all(feature = "native-gpu", not(target_arch = "wasm32")))]` module (`src/native_gpu.rs`).
   - Implement `NativeGpuRenderer`:
     - Lazily initializes `wgpu::Instance` → hardware `Adapter` (rejecting software/llvmpipe adapters in automatic mode, allowing override for testing) → `Device` + `Queue` + `vello::Renderer`.
     - Caches the compiled `vello::Scene` by scene hash/version (`set_scene`) so pan/zoom frames only compose the cached scene with an affine transform.
     - Reuses a pooled offscreen `wgpu::Texture` + staging `wgpu::Buffer` resized only when `(width, height)` changes; strips row-padding alignment (`COPY_BYTES_PER_ROW_ALIGNMENT = 256`) before returning tightly packed RGBA bytes.
     - Exposes per-stage timings (`scene_us`, `submit_us`, `readback_us`) when `PAPRIKA_DESKTOP_GPU_TIMINGS=1`.
2. **`apps/desktop/src-tauri` (opt-in `PAPRIKA_DESKTOP_NATIVE_GPU=1`):**
   - Register two binary Tauri IPC commands: `desktop_gpu_info` (adapter name, backend, supported), `desktop_gpu_set_scene`, and `desktop_gpu_render_view` returning `tauri::ipc::Response` (raw bytes).
   - Keep default behavior completely unchanged when `PAPRIKA_DESKTOP_NATIVE_GPU` is unset.
3. **`apps/web`:**
   - Inject an optional desktop GPU transport from the editor shell (keeping `frontends/canvas` free of Tauri globals, Rule 8).
   - Add a `NativeGpuBackend` behind `?renderer=native-gpu` (or selectable when `desktop_gpu_info` reports a hardware Vulkan adapter), blitting frames to the existing `<canvas>` via WebGL2 `texSubImage2D` (falling back to `putImageData` if WebGL2 is unavailable) and automatically falling back to `vello_cpu` on any IPC/device error.
   - Reuse the exact same `wasmPaintable` + overlap cascade and pixel-parity test harness.

### Local benchmark plan & acceptance gate

Run on the maintainer's Linux machine (real Vulkan GPU, 1× and 2× DPR) comparing `dom`, `vello_cpu`, and `native-gpu` on the worst-case 2,000-node document (`packages/e2e/test/perf`):

| Metric | What to measure | Target gate to accept Option A |
| --- | --- | --- |
| Pan/zoom p95 frame | Wheel pan + zoom on 2,000-node worst case | **≤ 8 ms** and **≥ 2× faster** than `vello_cpu` |
| Timing breakdown | `vulkan_submit_ms`, `readback_ms`, `ipc_ms`, `upload_ms` | Confirms whether readback+IPC stays small enough (< 5 ms at 1080p) |
| Scene update latency | Single-node edit + `set_scene` + first frame | **≤ 16 ms** |
| Pixel parity | Diff vs `vello_cpu` and DOM (`wasm.e2e` scenes, incl. overlap) | Matches `test:gpu` tolerance (zero overlap regressions) |
| Memory & binary size | Process RSS + VRAM delta; `.deb` / AppImage size delta | Acceptable delta; evaluate sharing `paprika-render` if binary bloat is high |
| Stability | Window resize, sleep/wake, device lost, fallback when `VK_ICD_FILENAMES` invalid | Clean fallback to `vello_cpu`, zero crashes |

**Outcomes after the local spike:**
- **Accept Option A** if it clears the gate cleanly.
- **Evaluate Option B (native subsurface)** only if `vulkan_submit_ms < 2 ms` while `readback_ms + ipc_ms` dominates (> 10 ms), proving the GPU win is real and only the copy path blocks it.
- **Close as Rejected / Superseded** if `vello_cpu` is already competitive on the maintainer's hardware or readback/driver fragility outweighs the gain — leaving the main branch completely untouched.

## Consequences

- **No commitment until measured:** because the spike is opt-in behind `PAPRIKA_DESKTOP_NATIVE_GPU=1`, we get real hardware numbers on Linux without risking regressions for existing desktop or web users.
- **Shared renderer code:** `crates/render/src/scene.rs` stays the single scene builder for browser WebGPU, browser `vello_cpu`, server `paprika-render`, and Linux native Vulkan.
- **Binary size watch-item:** if Option A is accepted, we should compare linking `crates/render` into `paprika-desktop` versus adding a local Unix-socket / shared-memory (`memfd`) GPU frame path into the already-bundled `paprika-render` sidecar so `vello` + `wgpu` are not shipped twice in the installer.
