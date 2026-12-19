# language: pt
@smoke
Funcionalidade: Spacing handles (padding e gap)
  Como designer ajustando o espaçamento de um frame com auto-layout
  Quero editar padding e gap arrastando as barras de spacing
  Para ajustar o layout sem abrir o inspetor

  # Comportamento validado contra apps/web/src/components/frontends/canvas/
  # overlays/spacing-handles.tsx + gestures/spacing-handle.ts (arrasto 1:1 em px,
  # Alt iguala os quatro lados) e o spec e2e handle-hints.e2e.test.ts
  # ([data-spacing="padding-top"], [data-spacing="gap-0"], hint "Padding superior").
  # Cada cenário cria um frame controlado (padding 0, gap 0, 2 filhos) via agente
  # MCP — o Contexto seleciona esse frame.

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto com um frame com auto-layout selecionado

  Cenário: Barra de padding edita o lado arrastado
    Quando eu arrasto a barra de padding do topo em 12px
    Então o padding top do frame é 12
    E os outros três lados permanecem 0

  Cenário: Alt iguala os quatro lados
    Quando eu seguro Alt e arrasto a barra de padding do topo em 8px
    Então os quatro lados do padding são 8

  Cenário: Commit do drag é um único passo de undo
    Quando eu arrasto a barra de padding do topo em 10px
    E eu pressiono "Ctrl+Z"
    Então o padding volta ao valor original em um único undo

  Cenário: Clique sem arrasto não escreve nada
    Quando eu clico na barra de padding sem arrastar
    Então a versão do documento não muda

  Cenário: Barra de vão edita layout.gap
    Quando eu arrasto a barra de vão para a direita em 6px
    Então o layout.gap do frame é 6

  @todo
  # Travado/instância: o cenário de instância exige biblioteca de componentes
  # publicada (pendência G7); travado seria automatizável junto com ele.
  Cenário: Barras ficam ocultas em frame travado ou instância
    Dado que o frame selecionado está travado
    Então as barras de spacing não são exibidas
    Dado que o nó selecionado é uma instância de componente
    Então as barras de spacing não são exibidas