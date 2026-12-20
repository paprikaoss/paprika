[🇺🇸 English](../../en-US/adr/0029-3d-transforms-perspective.md) | 🇧🇷 Português

# ADR 0029: Transformações 3D e perspectiva para Spatial UI (`PAP-A-104`)

- Status: Aceito (2026-12-20)
- Data: 2026-12-20
- Baseia-se em: [ADR 0001](0001-servidor-go-sqlite.md), [ADR 0002](0002-renderizador-canvas-rust-wasm.md), [ADR 0012](0012-renderizador-screenshots-rust.md)
- Pranchas de design: `docs/en-US/assets/boards/pap-a-104/` (`docs/en-US/design/draw-3d-transforms.mjs`)

## Contexto

Antes deste ADR, os nós do Paprika suportavam apenas rotação 2D em torno do eixo Z (`rotation`). Desenhar interfaces espaciais (spatial UI), cartões inclinados, painéis translúcidos em camadas, vistas isométricas e cartões frente/verso exige:

- Rotação fora do plano (`rotateX`, `rotateY`) e deslocamento de profundidade no eixo Z (`translateZ`) por nó.
- Ponto de fuga compartilhado (`perspective`) e contêineres com preservação de profundidade 3D (`transformStyle: "preserve-3d"`) em frames.
- Controle de visibilidade do verso (`backfaceVisible: false`) para planos inclinados e cartões dupla face.
- Caixas projetadas precisas em `get_bounds`, contornos de seleção, alças de redimensionamento e hit testing de ponteiro.
- Comportamento consistente nos dois núcleos (`packages/core` e `server/internal/core`), exports de código (HTML, React, Tailwind, SVG), renderizador WASM, contratos MCP e Inspetor.

## Decisão

### 1. Esquema do documento (`paprika/1`, retrocompatível)

Adicionamos campos opcionais sem quebrar a versão do formato:

- **Nós visuais com `rotation`** (`frame`, `rect`, `ellipse`, `text`, `image`, `path`, `shape`, `sprite`):
  - `rotateX?: number` (`-3600..3600` graus; omitido ou `0` = plano).
  - `rotateY?: number` (`-3600..3600` graus; omitido ou `0` = plano).
  - `translateZ?: number` (`-10000..10000` px; omitido ou `0` = `0`).
  - `backfaceVisible?: boolean` (omitido ou `true` = visível; `false` emite `backface-visibility: hidden`).
- **Nós `frame`:**
  - `perspective?: number` (`1..100000` px; omitido = sem perspectiva; emite CSS `perspective: <n>px` para os filhos).
  - `transformStyle?: "flat" | "preserve-3d"` (omitido ou `"flat"` = achatado; `"preserve-3d"` emite `transform-style: preserve-3d` para que filhos aninhados compartilhem a ordenação de profundidade 3D).
    - Nota: conforme a especificação CSS Transforms Level 2, `overflow: hidden` (`clip: true`) achata `preserve-3d`. Frames de palco 3D que precisem de filhos ordenados em Z devem usar `clip: false`.

Todos os campos aceitam `null` no `update` para restaurar o padrão omitido.

### 2. Renderização CSS (`nodeStyle`)

`nodeStyle` segue como fonte única para canvas, HTML, React e Tailwind:

- `transform` compõe os componentes não nulos na ordem canônica: `translateZ(<z>px) rotateX(<rx>deg) rotateY(<ry>deg) rotate(<rz>deg)`. Quando apenas `rotation` é diferente de zero, a saída é idêntica byte a byte a `rotate(<rz>deg)`.
- `perspective` num frame emite `perspective: <n>px`.
- `transformStyle: "preserve-3d"` num frame emite `transformStyle: "preserve-3d"`.
- `backfaceVisible: false` emite `backfaceVisibility: "hidden"`.

### 3. Caixa projetada e matemática de profundidade (`layout` / `get_bounds`)

- Quando `rotateX`, `rotateY` e `translateZ` são `0`/omitidos, `cornersOf` executa o caminho rápido 2D existente sem custo adicional.
- Quando há qualquer componente 3D, `cornersOf3D` transforma os quatro cantos locais em torno do centro do nó via `rotateZ → rotateY → rotateX → translateZ` (espelhando a ordem da direita para a esquerda do CSS) e projeta através do frame ancestral mais próximo com `perspective: d` usando `s = d / max(1e-3, d - z)` em torno do centro desse frame `(pcx, pcy)`.
- `LayoutBox.corners` expõe os quatro cantos 2D projetados, mantendo `get_bounds` idêntico entre TypeScript e Go (validado por goldens).

### 4. Hit testing, contornos e alças no canvas (`apps/web`)

- Nós com transformações 3D CSS têm hit testing nativo no navegador sobre o quadrilátero 3D projetado (`nodeAt(event.target)`).
- Em `CanvasRuntime.measure(id)`, sempre que o nó ou algum ancestral possui transformação 3D (`rotateX`, `rotateY`, `translateZ` ou `perspective`), `measureElement` usa diretamente a caixa projetada de `getBoundingClientRect()` (`rotation = 0` na sobreposição) em vez de tentar desfazer a rotação por `offsetWidth`/`offsetHeight`.
- Assim, `SelectionOutline`, `HoverOutline`, `SelectionHandlesOverlay`, seleção por caixa (marquee) e guias inteligentes acompanham automaticamente a caixa projetada.
- Patches de preview durante arrasto/rotação preservam `rotateX`/`rotateY`/`translateZ` existentes.

### 5. Renderizador WASM e exports

- **Canvas WASM (`wasmPaintable`):** adiciona a regra `transform-3d` em TS (`displayList.ts`) e Go (`displaylist.go`). Qualquer nó com `rotateX`/`rotateY`/`translateZ` não nulo, `perspective`, `transformStyle: "preserve-3d"`, `backfaceVisible === false`, ou descendente de um ancestral com qualquer desses campos delega a pintura ao DOM do navegador para preservar perspectiva, Z-buffer e hit testing nativos. Futuras projeções de malha/quad em GPU no `crates/render` poderão relaxar essa regra sem mudar o esquema.
- **HTML / React / Tailwind:** `nodeStyle` emite as propriedades CSS 3D nativamente; no Tailwind, `transform` 3D composto, `perspective`, `transformStyle` e `backfaceVisibility` permanecem em `style` inline para compatibilidade total entre Tailwind v3 e v4, enquanto `rotate(Ndeg)` 2D continua gerando `rotate-[Ndeg]`.
- **Exportação SVG:** transformações SVG 1.1 são estritamente afins 2D. Nós com transformações 3D emitem a projeção linear 2D `matrix(a b c d e f)` (encurtada por `rotateX`/`rotateY` e escalada pela perspectiva ancestral em `translateZ`) em torno do centro do nó, com um aviso explícito no resultado do export.

### 6. Inspetor e MCP

- `PositionSection` expõe os controles **3D e Perspectiva**: `Rotação X` (`RX`, `°`), `Rotação Y` (`RY`, `°`), `Profundidade Z` (`Z`, `px`), chave `Ocultar verso` e (em frames) `Perspectiva` (`px`) e chave `Preservar 3D`.
- `server/contract/mcp.json`, `server/contract/guide.pt-BR.md`, `docs/en-US/mcp.md` e `docs/pt-BR/mcp.md` documentam todos os campos novos.

## Consequências

- Zero quebras de compatibilidade em documentos 2D existentes, fixtures golden ou caminho rápido WASM.
- Perspectiva CSS 3D real, ordenação de profundidade (`preserve-3d`), ocultação de verso e hit testing/alças sobre a caixa projetada funcionam imediatamente no editor e nos exports HTML/React/Tailwind.
- A exportação SVG degrada de forma previsível para uma projeção afim 2D com aviso explícito; rasterização projetiva 3D no `paprika-render` (para screenshots headless sem DOM) fica preparada como evolução aditiva quando o `crates/render` ganhar shaders projetivos.
