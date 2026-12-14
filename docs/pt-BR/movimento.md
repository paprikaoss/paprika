# Movimento e micro-interações

[🇺🇸 English](../en-US/brand/motion.md) | 🇧🇷 Português

O Paprika é uma ferramenta de precisão e manipulação direta compartilhada por pessoas e agentes de IA. O movimento existe para deixar clara a origem de uma superfície, a troca de estado e onde um agente está atuando — ele nunca atrasa conteúdo ([PAP-A-064](backlog.md)) e nunca usa rebotes exagerados.

| Claro | Escuro |
|---|---|
| ![Prancha de movimento — claro](../en-US/assets/boards/PAP-A-162/01-motion-claro.png) | ![Prancha de movimento — escuro](../en-US/assets/boards/PAP-A-162/01-motion-escuro.png) |

## Princípios

1. **Conteúdo nunca espera.** Nós criados por pessoas ou agentes aparecem imediatamente com `opacity: 1` tanto no DOM quanto no WASM. Qualquer ênfase de chegada vive no anel de overlay, nunca escondendo o nó.
2. **Manipulação direta fica em `0ms`.** Arrastar, redimensionar, girar, mover a câmera e dar zoom nunca interpolam `left`, `top`, `width`, `height` nem transformações da câmera.
3. **Desaceleração curta e precisa.** As transições de interface ficam entre `120ms` e `280ms` na curva `cubic-bezier(0.2, 0, 0, 1)` — sem overshoot elástico.
4. **Zero commits extras no React.** O movimento nos primitives e nos overlays do canvas é 100% CSS usando tokens `@theme` e atributos de estado do `@ui-sdk` (`data-starting-style`, `data-ending-style`, `data-side`, `data-hot`), mantendo intactos os budgets de performance dos painéis e do editor.
5. **Respeito estrito a `prefers-reduced-motion: reduce`.** Tudo o que não é essencial é desligado direto nos tokens do `:root` (`0ms`, `scale: 1`, `offset: 0px`) e pelos utilitários `motion-reduce:*`.

## Tokens do tema (`apps/web/src/styles.css`)

### Durações

| Token | Valor | Movimento reduzido | Uso |
|---|---|---|---|
| `--motion-instant` | `0ms` | `0ms` | Arraste direto, resize, zoom, fallback de movimento reduzido |
| `--motion-fast` | `120ms` | `0ms` | Hover, foco, tooltip, switch, cores de aba e fade do painel, rotação do chevron, hover outline no canvas, escala de alças e dicas |
| `--motion-base` | `160ms` | `0ms` | Popover, menu, select, combobox, indicador do controle segmentado, entrada de pin no canvas |
| `--motion-slow` | `220ms` | `0ms` | Dialog e alert dialog, seções recolhíveis dos painéis, reordenação FLIP, anel do build replay |
| `--motion-deliberate` | `280ms` | `0ms` | Pilha de toasts, transição visão geral → canvas, entrada do padrão da marca |

### Curvas (easings)

| Token | Valor | Uso |
|---|---|---|
| `--motion-ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | Entradas de superfícies e respostas diretas |
| `--motion-ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | Saídas e descartes rápidos |
| `--motion-ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | Morphs no lugar: altura de seção, reordenação FLIP, indicador segmentado, pilha de toasts, thumb do switch |
| `--motion-ease-linear` | `linear` | Barra de tempo do toast e indicadores de carregamento |

### Geometria

| Token | Valor | Movimento reduzido | Uso |
|---|---|---|---|
| `--motion-scale-enter` | `0.96` | `1` | Escala inicial/final para popovers, menus, selects, comboboxes e diálogos |
| `--motion-offset-sm` | `4px` | `0px` | Deslocamento direcional por `data-side` em popovers, menus, selects e comboboxes |
| `--motion-offset-md` | `6px` | `0px` | Assentamento vertical em diálogos e alertas |

## Inventário de transições

### Primitives da interface (`PAP-A-163`)

| Primitive | Propriedades | Token | Movimento reduzido |
|---|---|---|---|
| `Popover`, `Menu`, `Select`, `Combobox` | `opacity`, `scale`, `translate` (por `data-side`) | `--motion-base` · `--motion-ease-out` | Troca imediata (`transition-none`) |
| `Dialog`, `AlertDialog` | Backdrop `opacity`; card `opacity`, `scale`, `translateY` | `--motion-slow` · `--motion-ease-out` | Troca imediata (`transition-none`) |
| `Tooltip` | `opacity`, deslocamento direcional de `2px` (`data-instant:transition-none`) | `--motion-fast` · `--motion-ease-out` | Troca imediata (`transition-none`) |
| `Toast` | Pilha `translate`, `scale`, `opacity`, `height` (`data-swiping:transition-none`); barra linear | `--motion-deliberate` · `--motion-ease-standard` | Apenas fade de opacidade; barra de tempo oculta |
| `PanelSection` e `SectionHeader` | Altura `--collapsible-panel-height`; chevron único `rotate-90`; FLIP (`useReorderMotion`) | `--motion-slow` / `--motion-fast` · `--motion-ease-standard` | Altura e ordem imediatas; foco preservado no título |
| `Tabs` e `SegmentedControl` | Cor da aba e fade do `TabsPanel` (`paprika-panel-in`); indicador deslizante | `--motion-fast` / `--motion-base` | Troca imediata (`transition-none` / `animate-none`) |
| `Switch` | Fundo da trilha e `translate-x` do thumb | `--motion-fast` · `--motion-ease-standard` | Troca imediata (`transition-none`) |
| Visão geral → Canvas | Card compartilhado / clip-path + padrão da marca | `--motion-deliberate` · `--motion-ease-out` | Cross-fade curto de `150ms`, sem padrão animado |

### Micro-interações no canvas (`PAP-A-164`)

| Overlay | Efeito | Token | Proteção |
|---|---|---|---|
| `BuildReplay` (`[data-build-outline]`) | Assentamento suave do anel (`paprika-build-ring`) na cor do agente | `--motion-slow` · `--motion-ease-out` | O nó aparece pronto em `opacity: 1`; desligado em `prefers-reduced-motion` |
| `Pins` e `Pin` | Pop-in (`paprika-pin-in`), hover `1.10x` / clique `0.95x`, halo suave em `claimed` (`paprika-pin-claimed`) | `--motion-base` / `--motion-fast` | Desligado em `prefers-reduced-motion` |
| `HoverOutline` e `SelectionOutline` | Fade curto (`paprika-fade-in`, `paprika-select-in`) apenas na entrada | `--motion-fast` · `--motion-ease-out` | Nunca interpola `left`/`top`/`width`/`height`; desligado em `prefers-reduced-motion` |
| `SelectionHandles` e `HintLabel` | Escala ativa nas alças de canto (`1.25x`) e rotação (`1.15x`) + preenchimento; arco de rotação e pílula (`paprika-hint-in`) | `--motion-fast` · `--motion-ease-out` | Usa CSS `translate` independente para não colidir com `transform` inline; desligado em `prefers-reduced-motion` |

## Como regerar as pranchas de referência

```bash
node docs/en-US/design/draw-motion.mjs --url http://127.0.0.1:4777/mcp --workspace <workspace-id> --png sim
```
