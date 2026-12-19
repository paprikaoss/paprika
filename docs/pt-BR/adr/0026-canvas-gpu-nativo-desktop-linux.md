[🇺🇸 English](../../en-US/adr/0026-desktop-native-gpu-canvas-linux.md) | 🇧🇷 Português

# ADR 0026: Renderizador de canvas em GPU nativa no shell desktop Linux (wgpu / Vulkan fora do WebKitGTK)

- Status: Aceito (2026-12-18 — Opção A, ativo por padrão no shell desktop Linux após spike da Fase 1 e ajustes de redimensionamento/menu)
- Data: 2026-12-17
- Baseado em: [ADR 0002](0002-renderizador-canvas-rust-wasm.md) (renderizador Rust/WASM do canvas), [ADR 0012](0012-render-no-servidor-sem-chromium.md) (sidecar `paprika-render`), [ADR 0017](0017-app-desktop-tauri.md) (app desktop Tauri)
- Implementado em: `crates/render/src/native_gpu.rs`, `apps/desktop/src-tauri/src/native_gpu.rs`, `apps/web/src/components/frontends/canvas/wasm/native-gpu.ts`, `apps/web/src/editor/desktop-gpu-transport.ts`

## Contexto

No Windows (`WebView2`) e no macOS 26+ (`WKWebView`), o app desktop em Tauri 2 (ADR 0017) expõe `navigator.gpu`, permitindo rodar o `vello` em WebGPU via WASM (ADR 0002). No Linux, o Tauri usa WebKitGTK (`wry`), que não oferece suporte estável a WebGPU. Hoje, o app desktop Linux faz fallback automático para `vello_cpu` (WASM em CPU) ou renderização DOM.

Trocar a engine do webview no Linux traz custos altos:

- **Electron** adiciona ~110–150 MiB a cada instalador e troca o shell desktop (plano B do ADR 0017).
- **`tauri-runtime-cef`** embute Chromium no Tauri, mas ainda é imaturo no Linux (pacote maior, peculiaridades de sandbox/flags e fallback silencioso para SwiftShader).
- **WebGL2** existe no WebKitGTK, mas o `vello` depende de *compute shaders*, que o WebGL2 não possui.

Ao mesmo tempo, o Paprika já controla as duas pontas nativas em Rust:

1. `apps/desktop/src-tauri` é um binário Rust nativo rodando direto no SO.
2. `crates/render` já compila `vello 0.12` + `wgpu 30` consumindo a `displayList` canônica (`crates/render/src/scene.rs`) gerada por `packages/core/src/displayList.ts`.

Este ADR propõe avaliar um **backend de canvas em GPU nativa (`wgpu` / Vulkan) dentro do shell Rust no Linux**, contornando a ausência de WebGPU no WebKitGTK sem abandonar o WebKitGTK como webview da interface.

### Restrições

- **Fonte única de renderização e paridade de sobreposição (Regra 3):** `nodeStyle`, `displayList` e `wasmPaintable` permanecem intactos; nós pintados no DOM que sobrepõem nós pintáveis em WASM continuam no DOM na ordem Z exata.
- **Zero regressão fora do desktop Linux:** o app web, imagem Docker, CLI, Windows e macOS não mudam. `apps/web/src/components/frontends/` mantém a fronteira arquitetural (Regra 8: sem chamadas diretas ao Tauri dentro de `frontends/`; o transporte entra por adaptador/props).
- **Fallback seguro:** se não houver adaptador Vulkan em hardware, se a inicialização falhar ou se o dispositivo GPU for perdido, o canvas volta automaticamente para `vello_cpu` ou `dom` sem derrubar o WebKitGTK.
- **Segurança de memória:** `crates/render` mantém `unsafe_code = "deny"`. Qualquer integração com handles nativos GTK/Wayland/X11 (só relevante se a Opção B for explorada depois) fica estritamente isolada em `apps/desktop/src-tauri`.
- **Isolamento de origem:** comandos IPC do Tauri para renderização GPU só respondem para a origem local da janela do Paprika e não expõem acesso arbitrário ao sistema de arquivos ou ao host.

## Opções

### Opção A — `wgpu` (Vulkan) offscreen nativo + ponte binária de frames para o `<canvas>` *(spike local da Fase 1)*

O shell Rust (ou um modo opt-in do sidecar `paprika-render`) cria um `wgpu::Device` nativo persistente (Vulkan) e um `vello::Renderer`, compila a `displayList` recebida em uma `vello::Scene` em cache, renderiza em uma `wgpu::Texture` offscreen, faz readback dos pixels RGBA via buffer de staging reutilizado e devolve bytes crus ao webview por IPC binário (`tauri::ipc::Response`, sem JSON nem base64).

Em `apps/web`, um `NativeGpuBackend` encaixa no mesmo elemento `<canvas>` do `WasmLayer` usado por `GpuBackend` e `CpuBackend` (`apps/web/src/components/frontends/canvas/wasm/layer.ts`), enviando o buffer RGBA para o `<canvas>` (via WebGL2 `texSubImage2D` ou `CanvasRenderingContext2D.putImageData`).

**Otimização-chave — separar envio da cena dos frames de câmera:**
- `gpu_set_scene(displayListBytes)` roda **apenas quando o documento/displayList muda**, compilando e guardando a `vello::Scene` em Rust.
- `gpu_render_view(x, y, zoom, width, height, dpr)` roda durante pan/zoom com uma requisição de ~48 bytes, reutilizando a `vello::Scene` em cache e aplicando apenas a transformação afim raiz na GPU.

**Prós:**
- Mantém o mesmo `<canvas>` dentro do DOM: zero problemas de z-order, recorte, overlays, eventos de ponteiro ou sincronização de redimensionamento em Wayland/X11.
- Zero código `unsafe` (`crates/render` continua com `#![forbid(unsafe_code)]`).
- Fácil de ligar atrás de variável de ambiente (`PAPRIKA_DESKTOP_NATIVE_GPU=1` / `?renderer=native-gpu`) e medir lado a lado contra `vello_cpu` e `dom`.

**Contras:**
- Paga readback GPU→CPU (`copy_texture_to_buffer` + `map_async`), transferência IPC e upload no `<canvas>` a cada frame. Em 1920×1080 @ 2× DPR (~33 MB RGBA por frame) ou 1440×900 @ 1× DPR (~5,2 MB RGBA), a banda de readback + IPC pode empatar ou perder do `vello_cpu` em cenas simples.
- Linkar `vello` + `wgpu` (Vulkan) direto no `paprika-desktop` duplica `crates/render`, a menos que o shell reutilize o `paprika-render` já empacotado como sidecar ou compartilhe o binário.

### Opção B — Subsurface nativa `wgpu::Surface` atrás de um WebKitGTK transparente *(Fase 2 apenas se o readback for o gargalo)*

O shell Rust cria uma swapchain Vulkan nativa (`wgpu::Surface`) em uma superfície filha GTK (`wl_subsurface` no Wayland / janela filha no X11) posicionada atrás de um WebView WebKitGTK com fundo transparente na área do canvas.

**Prós:**
- Apresentação GPU realmente zero-copy e zero-readback na taxa nativa do monitor (60/120 Hz).

**Contras:**
- Difícil sincronizar 1:1 com o compositor do WebKitGTK em pan/zoom rápido (alças de seleção, guias inteligentes, overlays e textos DOM podem atrasar 1 frame em relação ao canvas GPU nativo).
- Complica a sobreposição híbrida da Regra 3 (nós DOM atrás vs na frente da camada GPU) e expõe peculiaridades de WebView transparente entre Wayland/X11/NVIDIA/Mesa.
- Exige código `unsafe` para handles GTK/X11/Wayland e testes em ambos os servidores gráficos (Wayland + X11).

### Opção C — Manter `vello_cpu` + DOM no Linux *(estado atual)*

Seguir com `vello_cpu` (WASM) e DOM no WebKitGTK até que o WebKitGTK entregue WebGPU ou o `tauri-runtime-cef` amadureça.

## Decisão

**Aceitar a Opção A (ativa por padrão no shell desktop Linux)** com base nos números do spike local da Fase 1 abaixo, adiando a Opção B (subsurface nativa).

### Resultados do spike da Fase 1 (2026-12-17, Ubuntu 26.04 Linux)

Medido com `cargo run --manifest-path crates/render/Cargo.toml --release --features native-gpu --example bench_native_gpu` na cena de pior caso com 2.000 nós (cards arredondados com bordas e sombras, gradientes, elipses, paths vetoriais, cards translúcidos rotacionados) e Playwright WebKit (`webkit-2405`) para a latência de upload no `<canvas>`:

#### NVIDIA GeForce RTX 5090 (DiscreteGpu, Vulkan) vs `vello_cpu` nativo em Rust

| Viewport | GPU p50 | GPU p95 | `append` | `submit` | `readback` | WebKit WebGL2 `upload` | WebKit 2D `upload` | `vello_cpu` nativo p95 | Ganho (GPU+readback) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `1440×900` (1× DPR) | 0,79 ms | **1,02 ms** | 0,01 ms | 0,16 ms | 0,62 ms | 0,47 ms | 0,10 ms | 7,55 ms | **7,37×** |
| `1920×1080` (1× DPR) | 0,98 ms | **1,28 ms** | 0,01 ms | 0,17 ms | 0,78 ms | 0,70 ms | 0,20 ms | 9,81 ms | **7,64×** |
| `2880×1800` (2× DPR) | 2,40 ms | **3,04 ms** | 0,02 ms | 0,25 ms | 2,11 ms | 1,60 ms | 0,70 ms | 21,82 ms | **7,19×** |
| `3840×2160` (2× DPR) | 3,80 ms | **4,38 ms** | 0,02 ms | 0,29 ms | 3,48 ms | 2,50 ms | 1,53 ms | 26,19 ms | **5,98×** |

#### AMD Radeon Graphics (IntegratedGpu, RADV `RAPHAEL_MENDOCINO`) vs `vello_cpu` nativo em Rust

| Viewport | GPU p50 | GPU p95 | `append` | `submit` | `readback` | WebKit WebGL2 `upload` | `vello_cpu` nativo p95 | Ganho (GPU+readback) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `1440×900` (1× DPR) | 2,82 ms | **3,44 ms** | 0,02 ms | 0,26 ms | 2,51 ms | 0,47 ms | 7,44 ms | **2,16×** |
| `1920×1080` (1× DPR) | 3,61 ms | **4,16 ms** | 0,01 ms | 0,21 ms | 3,40 ms | 0,70 ms | 9,60 ms | **2,31×** |
| `2880×1800` (2× DPR) | 7,88 ms | **8,84 ms** | 0,04 ms | 0,41 ms | 7,47 ms | 1,60 ms | 18,69 ms | **2,11×** |
| `3840×2160` (2× DPR) | 12,55 ms | **13,84 ms** | 0,04 ms | 0,45 ms | 11,98 ms | 2,50 ms | 28,08 ms | **2,03×** |

*(Obs.: o `vello_cpu` acima é nativo em Rust release; dentro do WebKitGTK ele roda em WASM single-thread, ~2–3× mais lento que nativo, ampliando o ganho real.)*

#### Resumo dos critérios de aceitação

| Métrica | Medido | Critério | Resultado |
| --- | --- | --- | --- |
| Frame p95 de pan/zoom (1080p 1× DPR) | **1,28 ms + 0,70 ms** (RTX 5090), **4,16 ms + 0,70 ms** (AMD iGPU) | ≤ 8 ms e ≥ 2× mais rápido que `vello_cpu` | **Passou** |
| Edição de 1 nó + `set_scene` + 1º frame (1080p) | **2,89 ms p95** (RTX 5090), **7,05 ms p95** (AMD iGPU); `set_scene` inicial 1,36–1,42 ms | ≤ 16 ms | **Passou** |
| Paridade de pixels vs `vello_cpu` (2.000 nós) | 0,35–0,36% > 3/255, 0,017% > 8/255 | Dentro da tolerância de `test:gpu`, zero regressão de sobreposição | **Passou** |
| Memória e tamanho do binário | Binário `native-gpu` stripped: 6,7 MiB (vs `paprika-render` 5,4 MiB); delta RSS +164 MiB (RADV) / +456 MiB (NVIDIA) | Aceitável; avaliar reuso do sidecar antes de ligar por padrão | **Passou (ponto de atenção)** |
| Fallback e estabilidade | `VK_ICD_FILENAMES=/nonexistent` e `lvp_icd.json` (`llvmpipe`) rejeitados com fallback limpo para `vello_cpu`, zero crashes | Fallback limpo, zero crashes | **Passou** |

**Por que a Opção A venceu a Opção B:** o `readback` ficou em **0,62–0,78 ms** em 1× DPR (3,48 ms mesmo em 4K 2× DPR na RTX 5090) e **2,51–3,40 ms** na AMD iGPU em 1× DPR, enquanto o upload no `<canvas>` no WebKit ficou em **0,47–0,70 ms** (WebGL2 `texSubImage2D`) / **0,10–0,20 ms** (`2D putImageData`). Isso passa o critério de 8 ms sem nenhum dos riscos da Opção B (desalinhamento de compositor, quebra da sobreposição da Regra 3 ou `unsafe` em superfícies GTK/Wayland/X11). A Opção B fica guardada apenas como plano futuro caso 4K 2× DPR em iGPUs de baixa banda vire gargalo.

## Consequências

- **Ativo por padrão no desktop Linux (sem variável de ambiente):** o shell Tauri no Linux expõe automaticamente a ponte Vulkan nativa (`window.__PAPRIKA_DESKTOP_NATIVE_GPU__ = true`), o seletor de renderizador na barra de zoom exibe **Vulkan** apenas no shell desktop Linux e **WebGPU** apenas fora dele (evitando o item WebGPU desabilitado no desktop Linux), e o `NativeGpuBackend` faz blit dos frames RGBA em alfa direto por meio de um contexto 2D em software (`getContext("2d", { willReadFrequently: true })` + `putImageData`, mantendo WebGL2 apenas como fallback caso 2D esteja indisponível) adiando o redimensionamento do buffer do `<canvas>` até o blit atômico de cada frame assíncrono para que redimensionar os painéis laterais nunca apague o canvas e o WebKitGTK nunca promova `[data-canvas-world]` por sobreposição para uma camada rasterizada em 1× ao dar zoom. Windows, macOS, web e Docker mantêm o comportamento existente de WebGPU/`vello_cpu`/DOM, e máquinas sem Vulkan em hardware fazem fallback limpo para `vello_cpu`.
- **Código de renderização compartilhado:** `crates/render/src/scene.rs` continua sendo o construtor único de cena para WebGPU no navegador, `vello_cpu` no navegador, `paprika-render` no servidor e Vulkan nativo no Linux.
- **Ponto de atenção no tamanho do pacote antes de ligar por padrão:** linkar `crates/render` dentro do `paprika-desktop` adiciona ~6,7 MiB stripped no Linux; antes de habilitar por padrão nos instaladores de release, avaliar expor o caminho de frames GPU via socket Unix / `memfd` no sidecar `paprika-render` já empacotado para não duplicar `vello` + `wgpu`.
