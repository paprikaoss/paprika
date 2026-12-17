[🇺🇸 English](../../en-US/adr/0026-desktop-native-gpu-canvas-linux.md) | 🇧🇷 Português

# ADR 0026: Renderizador de canvas em GPU nativa no shell desktop Linux (wgpu / Vulkan fora do WebKitGTK)

- Status: Proposto (2026-12-17 — spike local em Linux)
- Data: 2026-12-17
- Baseado em: [ADR 0002](0002-renderizador-canvas-rust-wasm.md) (renderizador Rust/WASM do canvas), [ADR 0012](0012-render-no-servidor-sem-chromium.md) (sidecar `paprika-render`), [ADR 0017](0017-app-desktop-tauri.md) (app desktop Tauri)
- Código tocado por um spike: `crates/render/`, `apps/desktop/src-tauri/`, `apps/web/src/components/frontends/canvas/wasm/`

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

## Decisão proposta (experimento local primeiro)

Começar com um **spike local em Linux da Opção A** na máquina do mantenedor antes de aceitar a Opção A, investir na Opção B ou permanecer na Opção C.

### Escopo do spike da Fase 1

1. **`crates/render` (feature `native-gpu`):**
   - Habilitar o backend nativo do `wgpu` (`vulkan`) em um módulo `#[cfg(all(feature = "native-gpu", not(target_arch = "wasm32")))]` (`src/native_gpu.rs`).
   - Implementar `NativeGpuRenderer`:
     - Inicializa sob demanda `wgpu::Instance` → `Adapter` em hardware (recusando adaptadores em software/`llvmpipe` no modo automático, com override para testes) → `Device` + `Queue` + `vello::Renderer`.
     - Mantém em cache a `vello::Scene` compilada por hash/versão (`set_scene`) para que frames de pan/zoom componham a cena em cache apenas com transformação afim.
     - Reutiliza `wgpu::Texture` offscreen + `wgpu::Buffer` de staging redimensionados só quando `(width, height)` muda; remove o padding de linha (`COPY_BYTES_PER_ROW_ALIGNMENT = 256`) antes de devolver RGBA compacto.
     - Expõe tempos por etapa (`scene_us`, `submit_us`, `readback_us`) quando `PAPRIKA_DESKTOP_GPU_TIMINGS=1`.
2. **`apps/desktop/src-tauri` (opt-in `PAPRIKA_DESKTOP_NATIVE_GPU=1`):**
   - Registrar os comandos IPC binários: `desktop_gpu_info` (nome do adaptador, backend, suporte), `desktop_gpu_set_scene` e `desktop_gpu_render_view` retornando `tauri::ipc::Response` (bytes crus).
   - Manter o comportamento padrão totalmente inalterado sem `PAPRIKA_DESKTOP_NATIVE_GPU`.
3. **`apps/web`:**
   - Injetar o transporte opcional de GPU do desktop pela casca do editor (mantendo `frontends/canvas` livre de globais do Tauri, Regra 8).
   - Adicionar `NativeGpuBackend` atrás de `?renderer=native-gpu` (ou selecionável quando `desktop_gpu_info` confirmar adaptador Vulkan em hardware), desenhando os frames no `<canvas>` existente via WebGL2 `texSubImage2D` (com fallback para `putImageData` se WebGL2 não existir) e voltando automaticamente para `vello_cpu` em qualquer erro de IPC ou dispositivo.
   - Reaproveitar exatamente o mesmo `wasmPaintable`, cascata de sobreposição e suíte de paridade de pixels.

### Plano de benchmark local e critério de decisão

Rodar na máquina Linux do mantenedor (GPU Vulkan real, 1× e 2× DPR) comparando `dom`, `vello_cpu` e `native-gpu` no documento de pior caso com 2.000 nós (`packages/e2e/test/perf`):

| Métrica | O que medir | Critério para aceitar a Opção A |
| --- | --- | --- |
| Frame p95 de pan/zoom | Roda do mouse (pan + zoom) no pior caso de 2.000 nós | **≤ 8 ms** e **≥ 2× mais rápido** que `vello_cpu` |
| Quebra de tempos | `vulkan_submit_ms`, `readback_ms`, `ipc_ms`, `upload_ms` | Confirma se readback + IPC ficam pequenos (< 5 ms em 1080p) |
| Latência de atualização da cena | Edição de 1 nó + `set_scene` + 1º frame | **≤ 16 ms** |
| Paridade de pixels | Diff contra `vello_cpu` e DOM (cenas de `wasm.e2e`, incl. sobreposição) | Dentro da tolerância de `test:gpu` (zero regressões de sobreposição) |
| Memória e tamanho do binário | Delta de RSS + VRAM; impacto no `.deb` / AppImage | Delta aceitável; avaliar reuso do `paprika-render` se o binário crescer muito |
| Estabilidade | Redimensionar janela, suspender/acordar, perda de GPU, `VK_ICD_FILENAMES` inválido | Fallback limpo para `vello_cpu`, zero crashes |

**Desfechos após o spike local:**
- **Aceitar a Opção A** se passar nos critérios acima.
- **Avaliar a Opção B (subsurface nativa)** apenas se `vulkan_submit_ms < 2 ms` enquanto `readback_ms + ipc_ms` dominar (> 10 ms), provando que o ganho da GPU é real e que só o caminho de cópia trava o resultado.
- **Encerrar como Rejeitado / Arquivado** se o `vello_cpu` já for competitivo no hardware do mantenedor ou se a fragilidade de drivers Vulkan/readback superar o ganho — mantendo a `main` intacta.

## Consequências

- **Sem compromisso antes de medir:** como o spike fica atrás de `PAPRIKA_DESKTOP_NATIVE_GPU=1`, obtemos números reais em hardware Linux sem risco de regressão para usuários atuais do desktop ou web.
- **Código de renderização compartilhado:** `crates/render/src/scene.rs` continua sendo o construtor único de cena para WebGPU no navegador, `vello_cpu` no navegador, `paprika-render` no servidor e Vulkan nativo no Linux.
- **Ponto de atenção no tamanho do pacote:** se a Opção A for aceita, devemos comparar linkar `crates/render` dentro do `paprika-desktop` versus expor um caminho de frames GPU via socket Unix / memória compartilhada (`memfd`) no sidecar `paprika-render` já empacotado, evitando duplicar `vello` + `wgpu` no instalador.
