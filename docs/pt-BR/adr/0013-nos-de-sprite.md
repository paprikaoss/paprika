[🇺🇸 English](../../en-US/adr/0013-sprite-nodes.md) | 🇧🇷 Português

# ADR 0013: Nós de sprite para pixel art

| Campo | Valor |
|---|---|
| Status | Aceito (escolha do mantenedor, 2026-12-02: opção D) |
| Data | 2026-12-02 |
| Código | `packages/core` (`schema.ts`, `ops.ts`, um `sprite.ts` novo, `displayList.ts`, `style.ts`, `render.ts`), porte em Go em `server/internal/core`, `server/internal/server` (screenshot e export pelo `paprika-render`), `server/contract/mcp.json`, `apps/web` (canvas, camadas e, depois, o modo de edição de pixels) |
| Backlog | AB, PAP-A-110 (este ADR), depois PAP-A-111..116 |
| Pesquisa | [Spike de pixel art](../research/pixel-art-2d.md), [referência do Aseprite](../research/aseprite-reference.md) (PR #361) |

## Contexto

O mantenedor desenha arte 2D de jogos em um editor dedicado de pixel art e quer fazer esse trabalho no Paprika, com agentes desenhando pelo MCP. Hoje nada no documento guarda pixels editáveis: uma `image` é um arquivo importado, e uma grade de nós `rect` custaria um nó por pixel.

O PAP-A-109 (#360) fez a `image` ampliar com bordas de pixel nítidas (`rendering: "pixelated"`) em todos os renderizadores, que é a metade de desenho deste ADR.

O que mudou desde o spike (2026-11-28):

- O Chrome saiu do servidor no ADR 0012 (etapa 4). Agora o `paprika-render` desenha screenshots e exports raster a partir da display list do core, em vez de o Chromium renderizar o DOM. O plano do spike (apenas `<canvas>` no DOM, `wasmPaintable` falso e Chromium para screenshots) deixou de funcionar no servidor, então o sprite precisa chegar à display list.
- A display list já desenha imagens (tipo 8, ADR 0012 etapa 3e) e usa amostragem por vizinho mais próximo com `pixelated` (#360). Como um frame de sprite composto é um buffer RGBA, ele pode reutilizar o mesmo tipo de item.
- O Aseprite é a referência de interoperabilidade (escolha do mantenedor, 2026-12-02, PR #361). O Paprika segue o vocabulário e o formato de arquivo público dele, sem adotar o código, a aparência ou o mapa de teclas.

## Opções

| | D. Nó `sprite` + filhos `sprite_layer` + op `paint` (recomendada) | E. Cels como nós | B. `image` editável |
|---|---|---|---|
| Forma | O sprite guarda grade, paleta, frames e tags; cada camada é um nó filho que guarda seus cels | Um nó `sprite_cel` por camada × frame | `image` ganha `pixels`, `palette`, `frames` |
| Camadas | Reusa a árvore: `visible`, `locked`, `opacity`, renomear, reordenar e o painel de camadas | Igual, mais um nó por cel | Um blob numa folha; sem a maquinaria de camadas |
| Um traço grava | Uma linha da camada (o cel dela) | Uma linha do cel | A linha inteira da imagem |
| Inserir um frame | Uma op `sprite_frames` troca as chaves dos cels de cada camada | Move ou renomeia muitos nós | Reescreve o blob |
| Veredito | Gravações pequenas, reusa a maquinaria de nós, uma op nova | Alternativa se as linhas de camada crescerem demais | Rejeitada: mistura um arquivo importado com um documento editável |

## Decisão (opção D)

### Modelo

```text
sprite                        nó de cena, numa página ou dentro de um frame, como uma imagem
  x, y, width, height         caixa na página; um sprite novo tem gridWidth*escala × gridHeight*escala
  gridWidth, gridHeight       1..1024 pixels cada
  colorMode                   "indexed" | "rgba"
  palette                     até 256 [{color: "#rrggbbaa" | "$token", name?}]
  transparentIndex            number | null (indexed; 0 por padrão, como no Aseprite)
  frames                      1..512 [{duration: ms}]
  tags                        [{name, from, to, direction: forward | reverse | pingpong | pingpong_reverse, repeat?}]
  children                    ids de sprite_layer, de baixo para cima

sprite_layer                  filho de um sprite apenas
  name, visible, locked, opacity
  reference?                  true: aparece na edição, fica fora do spriteRaster, dos exports e das folhas
  cels                        {"<frame>": {x, y, w, h, data} | {link: <frame>}}
```

#### Modos de cor e codificação de cels

Arquivos em tons de cinza (grayscale) entram como `rgba` com valores de cinza. Não existe um terceiro modo de cor.

O campo `data` guarda os pixels do cel linha a linha, com 1 byte por pixel (`indexed`) ou 4 bytes (`rgba`), comprimidos com run-length encoding (RLE) e codificados em base64. O RLE mantém os dois cores idênticos byte a byte com poucas dezenas de linhas e sem codec, o que mantém os goldens estáveis. Cada cel guarda apenas a sua caixa delimitadora, e `{link: n}` reutiliza os pixels do frame `n`.

#### Paleta e tokens

Uma entrada de paleta pode ser `"$token"`, para que um modo de tema troque a paleta (como temas noturnos ou cores de time) sem mexer nos pixels. Pixels indexados são resolvidos pela paleta quando o frame é composto.

#### Limites

- Grade: até 1024 × 1024 pixels
- Frames: até 512
- Camadas: até 64
- Entradas de paleta: até 256
- Tamanho de linha de camada: teto no tamanho codificado de uma linha de camada; gravações acima do limite são recusadas com o tamanho atual e o teto

Os snapshots por página (ADR 0008) deixam um conjunto grande de sprites fora da primeira carga das outras páginas.

### Ops

#### `paint`

`{op: "paint", id: <camada>, frame, runs: [{x, y, values}] | rect: {x, y, w, h, data}}`

A op `paint` grava pixels no cel, amplia a caixa delimitadora quando necessário e devolve o inverso como outro `paint` com os valores anteriores exatamente desses pixels. O histórico fica proporcional ao traço. Pintar um cel vinculado exige `unlink: true`, para que uma edição nunca altere outro frame de surpresa.

#### `sprite_frames`

`{op: "sprite_frames", id: <sprite>, action: insert | delete | move | duplicate, at, count?, to?}`

A op `sprite_frames` troca as chaves dos cels de cada camada e atualiza os intervalos das tags, com inverso exato.

#### Ops existentes e paridade entre os cores

Todo o resto usa ops comuns. Grade, paleta, duração dos frames e tags usam `update` no sprite (com chaves do PAP-A-117 onde couber). Camadas usam `create`, `delete` e `move` em nós `sprite_layer`.

Os dois cores implementam todas as ops com goldens para cada caso, como toda op (regra 4 do AGENTS).

### Renderização

#### Composição raster

`spriteRaster(doc, spriteId, frame)` compõe as camadas visíveis e não de referência, de baixo para cima, usando blend normal, opacidade da camada e matemática inteira. O resultado é um buffer RGBA do tamanho da grade. A função existe nos dois cores e tem goldens.

#### Display list e WASM

Um sprite emite o item de imagem (tipo 8) na display list com `pixelated` ligado, usando a imagem vinda de `spriteRaster` em vez de um arquivo decodificado. O canvas WASM e o `paprika-render` já desenham o tipo 8 com amostragem por vizinho mais próximo e recorte por cantos e pais, então não há tipo de item novo nem regra de fallback nova. O host passa o buffer composto do mesmo jeito que passa imagens decodificadas hoje.

#### Canvas DOM

O renderizador DOM desenha em um `<canvas>` do tamanho da grade, preenchido pelo `spriteRaster` e ampliado com `image-rendering: pixelated`. O resultado fica em cache por `(sprite, frame, versão)`.

#### Exports e seleção de frame

HTML e React gravam o frame atual como data URL PNG com `image-rendering: pixelated`; o SVG grava a mesma `<image>`. As entregas para jogo (folha PNG + JSON, GIF, WebP e PNG por frame) saem do `spriteRaster` em Go (PAP-A-112).

O canvas mostra o frame em edição ou em reprodução. Screenshots e exports recebem o parâmetro `frame` (padrão `0`).

### Modo time e agentes

Uma linha de camada segue resolução last-writer-wins na sincronização de time, como qualquer outro campo. Merge por tile (por exemplo, tiles de 16 × 16 como chaves) fica para depois do MVP e precisa de uma nota própria no ADR de sync.

#### Superfície MCP (PAP-A-113)

- `create_sprite`, `edit_frames`, `export_sprite` e `import_sprite`
- `paint_pixels`: aceita `rows` + `legend` para arte indexada, `points` e primitivas
- `get_pixels`: retorna linhas ou PNG com teto de região, além de diff de frames e lint de sprite como opções
- `set_palette`: suporta `remap`
- `render_screenshot`: adiciona `frame` e `onion`

## Consequências

- Os dois cores ganham sete campos de nó e duas ops. Um `sprite` aceita apenas filhos `sprite_layer`, e uma camada não sai do seu sprite.
- Não há mudança no `paprika-render` nem no protocolo dele, porque o sprite entra como mais uma imagem.
- A importação de `.ase` (PAP-A-115) mapeia camadas, cels vinculados, paleta, frames e tags um para um, inclusive `pingpong_reverse`. Tilemaps, modos de blend, grupos e user data vão para `warnings`.
- O primeiro PR do core inclui um cenário de desempenho (regra 7) para um sprite de 256 × 256 com 8 camadas × 24 frames, que mede abertura, navegação entre frames e um traço de 200 pixels.
- Se as linhas de camada passarem do teto no uso real, a opção E (cels como nós) entra como alternativa por trás das mesmas ops.

### Notas da implementação

No PAP-A-111, `isContainer` ficou como estava. Renderizadores e layout tratam o sprite como folha, enquanto os percursos estruturais (excluir, duplicar, aninhamento e sincronização de time) passam por `treeChildren`. Depois (2026-12-20), sprites ganharam suporte completo a grupos e componentes: podem ser agrupados, ficar dentro de frames componentes/instâncias (e slots) e ser marcados diretamente como componentes reutilizáveis (`component: true` / `instanceOf` em `sprite`). Pixels e camadas nas instâncias seguem o componente em modo somente leitura; overrides de cena (`fill`, `opacity`, `visible`) funcionam e `detach` libera a pintura independente.

No PAP-A-123 (decidido em 2026-12-02), o delta do WS passou a evitar o reenvio de uma camada grande a cada traço. Quando uma linha de nó acima de 16 KB mantém o tipo e muda só algumas chaves, ela sai como `nodes.patch: {id: {set: {caminho: valor}, del: [caminho]}}`, em que o caminho é um campo (`"opacity"`) ou uma chave de um campo objeto (`"cels.3"`). O modelo do documento não muda, mas o SQLite ainda regrava a linha inteira da camada (PAP-A-124).

## Não decidido aqui

- A aparência e o mapa de teclas do modo de edição de pixels (PAP-A-114, prancha design-first).
- O layout do JSON de export: o do Paprika por padrão, mais o layout de folha do Aseprite como opção (PAP-A-112/113, como o PR #361 propõe).
- Modos de blend, grupos de camadas, tilemaps, slices, simetria e os outros itens pós-MVP do PAP-A-116.
