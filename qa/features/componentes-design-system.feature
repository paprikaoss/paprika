# language: pt
Funcionalidade: Componentes, Design System e Bibliotecas (RF-03)
  Como designer ou agente MCP usando o Paprika
  Quero criar componentes com instâncias e overrides, gerenciar tokens e regras na página Design system e compartilhar bibliotecas
  Para que o sistema de design permaneça consistente entre telas e workspaces

  # Evidência de código: server/contract/mcp.json (create_component, create_instance,
  # detach, propose_tokens, set_tokens, set_design_rules, get_design_system,
  # create_library, publish_library, search_components, load_library);
  # server/internal/server/http.go (DELETE /api/workspaces/:id -> 409 com loadedBy);
  # apps/web/src/components/frontends/pages-panel/pages-panel.tsx (entrada fixa Design system);
  # apps/web/src/components/frontends/design-system/design-system-page.tsx e rule-editor.tsx.

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial

  @design-system
  Cenário: Criar componente e instância via MCP e propagar edições do mestre
    Quando o agente cria o componente "Botão DS" com texto "Salvar" e fill "#3355ff"
    E o agente instancia o componente "Botão DS" como "Botão Ação"
    Então a instância "Botão Ação" aparece no canvas vinculada ao componente "Botão DS"
    Quando o agente altera o fill do componente mestre para "#14532d" e o texto para "Confirmar"
    Então a instância "Botão Ação" recebe o fill "#14532d" e o texto "Confirmar"

  @design-system
  Cenário: Override em filho de instância é preservado quando o mestre muda e detach desvincula a instância
    Dado que existem o componente "Botão DS" com texto "Salvar" e fill "#3355ff" e a instância "Botão Override"
    Quando o agente sobrescreve o texto do filho da instância para "Enviar" e a cor para "#fef08a"
    E o agente altera o texto do componente mestre para "Confirmar" e o tamanho da fonte para 20
    Então o filho da instância preserva o texto "Enviar" e a cor "#fef08a" e herda fontSize 20
    Quando o agente executa detach na instância "Botão Override"
    E o agente altera o fill do componente mestre para "#7c2d12"
    Então a instância desvinculada vira frame independente e não recebe o fill "#7c2d12"

  @design-system
  Cenário: Página fixa Design system não pode ser renomeada nem excluída e exibe tokens e regras
    Dado que o agente configurou o token de cor "brand.accent" com "#c43d27" e a regra "ds-colors" no design system
    Quando eu abro a página fixa "Design system" no painel de páginas
    Então a entrada "Design system" não pode ser renomeada nem excluída
    E a página "Design system" exibe o token "brand.accent" e a regra "ds-colors" sem criar nós no documento

  @design-system
  Cenário: Criar e salvar regra de design system pela interface persiste no documento e na API
    Quando eu abro a página fixa "Design system" no painel de páginas
    E eu crio e salvo uma regra pela interface com o texto "Usar apenas tokens semânticos nas cores de fundo" e checagem token-only
    Então a regra "Usar apenas tokens semânticos nas cores de fundo" aparece listada na página "Design system" com checagem token-only
    E a regra "Usar apenas tokens semânticos nas cores de fundo" persiste no documento e é retornada por get_design_system

  @design-system
  Cenário: propose_tokens interpreta CSS, Tailwind e DTCG sem gravar e recusa caminhos de filesystem
    Quando o agente chama propose_tokens para CSS, Tailwind e JSON DTCG
    Então propose_tokens devolve propostas válidas para os 3 formatos sem alterar o documento
    Quando o agente chama propose_tokens com caminhos de filesystem "/etc/passwd" e "../tokens.json"
    Então propose_tokens recusa os caminhos de filesystem com erro

  @design-system
  Cenário: set_tokens com $name e modo de tema reflete em get_design_system e na página Design system
    Quando o agente define o token de cor "brand.primary" como "#c43d27" na coleção "brand" com modo "dark" "#ff7a5c"
    E o agente cria um retângulo usando o token "$brand.primary" no fill
    Então get_design_system retorna o token "brand.primary" com valor "#c43d27", coleção "brand" e modo "dark" "#ff7a5c"
    Quando eu abro a página fixa "Design system" no painel de páginas
    Então a página "Design system" exibe o token "brand.primary" com a coluna do modo "dark"

  @design-system
  Cenário: Ciclo de biblioteca — publicar, buscar, carregar, instanciar e recusar exclusão em uso
    Dado que o agente criou e publicou a biblioteca "Kit Marca BDD" com o componente "Botão Primário"
    Quando o agente busca "botao" com search_components
    Então search_components encontra o componente "Botão Primário" da biblioteca "Kit Marca BDD"
    Quando o agente carrega a biblioteca "Kit Marca BDD" no workspace "App Consumidor" e instancia "Botão Primário"
    Então o workspace "App Consumidor" exibe a instância da biblioteca com cópia somente leitura
    Quando tento excluir a biblioteca "Kit Marca BDD" enquanto ela está carregada
    Então a exclusão da biblioteca é recusada com 409 listando "App Consumidor" em loadedBy
