# language: pt
Funcionalidade: Vetores avançados, snapping de ponto vetorial e estilo hand-drawn
  Como designer ou agente MCP criando ilustrações e diagramas no Paprika
  Quero espelhar nós, combinar regiões com shape_builder, editar vector networks,
  aplicar estilo hand-drawn determinístico e contar com snapping vetorial e de meio-pixel
  Para produzir desenhos vetoriais precisos com undo atômico e exportação fiel

  # Referências de contrato e código:
  # - PR #744: mirror_nodes, shape_builder e vector networks (path.network)
  #   packages/core/src/mirror.ts, shapeBuilder.ts, vectorNetwork.ts, server/contract/mcp.json
  # - PR #741: snapping de ponto vetorial / meio-pixel e estilo hand-drawn (handDrawn, roughness)
  #   packages/core/src/sketch.ts, style.ts, apps/web/src/components/frontends/canvas/snap.ts,
  #   gestures/path-edit.ts, overlays/path-edit.tsx

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"

  @vetores @mcp
  Cenário: mirror_nodes espelha path com arco e ordem de frame horizontalmente em um único undo
    Dado que o canvas está aberto na página inicial
    Quando o agente cria um path com arco e rotação e um frame row ordenado para espelhamento
    E o agente chama mirror_nodes horizontalmente no path e no frame em uma única chamada
    Então o path espelhado tem geometria de arco invertida, rotação negada e posição refletida no documento
    E os filhos do frame row têm sua ordem invertida no documento
    Quando o agente chama step_history com direction "undo"
    Então o path e o frame row restauram integralmente geometria, posições, rotação e ordem original

  @vetores @mcp
  Cenário: mirror_nodes cria cópia espelhada verticalmente com espaçamento e reverte no undo
    Dado que o canvas está aberto na página inicial
    Quando o agente cria um path assimétrico para cópia espelhada vertical
    E o agente chama mirror_nodes verticalmente com cópia e espaçamento 16
    Então a cópia espelhada vertical aparece posicionada abaixo com geometria invertida no documento e no canvas
    Quando o agente chama step_history com direction "undo"
    Então a cópia espelhada vertical é removida do documento e do canvas

  @vetores @mcp
  Cenário: shape_builder inspeciona regiões, subtrai sobreposição e une regiões adjacentes com undo
    Dado que o canvas está aberto na página inicial
    Quando o agente cria dois retângulos sobrepostos para o shape_builder
    E o agente inspeciona as regiões via shape_builder
    Então o shape_builder reporta 3 regiões elementares sem alterar o documento
    Quando o agente subtrai a região central e une as restantes via shape_builder
    Então o resultado vetorial substitui os retângulos originais no documento e no canvas
    Quando o agente chama step_history com direction "undo"
    Então os dois retângulos originais do shape_builder retornam ao documento e ao canvas
    Quando o agente une duas regiões adjacentes preservando as origens via shape_builder
    Então o novo path unido coexiste com os retângulos originais e é removido ao desfazer

  @vetores @mcp
  Cenário: Vector network com vértices compartilhados, tangentes e região fechada persiste, renderiza e exporta SVG
    Dado que o canvas está aberto na página inicial
    Quando o agente cria uma vector network com região fechada, junção em T e curva Bézier
    Então a vector network persiste vértices, segmentos e região com path compilado no documento e no canvas
    Quando o agente atualiza os vértices da vector network
    Então o path compilado e as dimensões da vector network são recalculados no documento
    E o export_code em SVG da vector network preserva a geometria compilada
    E o agente recebe erro ao enviar uma vector network com índice de segmento inválido

  @vetores @mcp
  Cenário: Estilo hand-drawn persiste em formas, conectores e paths, renderiza de forma determinística e reverte no undo
    Dado que o canvas está aberto na página inicial
    Quando o agente cria um diagrama e um path com estilo hand-drawn e rugosidade configurada
    Então o documento persiste handDrawn e roughness nas formas, conector e path
    E o canvas e o export_code em SVG renderizam curvas orgânicas determinísticas para o estilo hand-drawn
    Quando o agente desativa o estilo hand-drawn do path e desfaz com step_history
    Então o path restaura o estilo hand-drawn anterior no documento e no canvas

  @vetores
  Cenário: Snapping de ponto vetorial alinha em bordas com guias e aplica meio-pixel em traço ímpar
    Dado que existe uma página dedicada com um retângulo de referência e um path com traço de 1px
    Quando eu entro na edição de pontos do path no canvas
    E arrasto uma âncora do path para perto da borda do retângulo de referência
    Então as guias de alinhamento aparecem durante o arraste e a âncora encaixa na borda do retângulo
    Quando arrasto a âncora do path de traço 1px para uma posição livre sem alinhamento
    Então a coordenada gravada no path obedece ao grid de meio-pixel
    Quando eu desativo o snap na barra de zoom e arrasto a âncora perto da borda de referência
    Então as guias de alinhamento não aparecem durante o arraste com snap desligado
