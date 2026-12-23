# language: pt
Funcionalidade: Fluxos avançados do agente MCP no canvas
  Como usuário trabalhando com um agente de design via MCP
  Quero que posicionamento automático, diagramas, ajuste por referência e ferramentas de caminho funcionem de forma previsível e reversível
  Para compor telas complexas sem sobreposições acidentais nem regressões silenciosas

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial

  @mcp-avancado
  Cenário: create_nodes com place posiciona sem sobreposição e avisa em overlap intencional
    Quando o agente cria frames usando os modos de place free, right e below
    Então os novos frames ficam posicionados sem sobreposição entre si nem com o conteúdo existente
    Quando o agente cria um frame sobreposto intencionalmente com place none
    Então a resposta do MCP inclui um aviso de sobreposição com espaço livre sugerido

  @mcp-avancado
  Cenário: draw_diagram cria fluxograma com conectores e relayout reorganiza em um único passo de undo
    Quando o agente chama draw_diagram com formas e conectores elbow e straight
    Então as formas e conectores aparecem no canvas com o cotovelo contornando o obstáculo
    Quando o agente chama draw_diagram com relayout true movendo uma forma
    Então a forma e os conectores são atualizados em um único passo de histórico
    Quando o agente desfaz o relayout via step_history
    Então a forma do diagrama volta à posição anterior ao relayout

  @mcp-avancado
  Cenário: fit_to_reference mede IoU determinístico, converge ao melhorar e não sobrescreve quando piora
    Dado que existe um frame de ajuste com um retângulo desalinhado em relação à referência
    Quando o agente chama fit_to_reference com a imagem de referência
    Então o ajuste é aplicado aumentando o IoU renderizado de forma determinística
    Dado que existe um frame recortado cujo ajuste pioraria o IoU renderizado
    Quando o agente chama fit_to_reference no retângulo recortado
    Então fit_to_reference não sobrescreve o documento quando a mudança piora o encaixe

  @mcp-avancado
  Cenário: create_shape_path, round_path_corners e normalize_paths transformam caminhos com undo
    Quando o agente cria uma estrela e um polígono com create_shape_path
    Então ambos os nós são criados como path e exibidos no canvas
    Quando o agente arredonda os cantos do polígono com round_path_corners
    Então o caminho do polígono passa a conter arcos e o undo restaura os cantos retos
    Quando o agente normaliza caminhos desalinhados com normalize_paths
    Então a caixa do caminho passa a abraçar a tinta, paths com viewBox são pulados e o undo restaura a caixa original
