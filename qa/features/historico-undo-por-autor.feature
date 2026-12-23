# language: pt
@smoke
Funcionalidade: Histórico e undo por autor
  Como designer trabalhando em um canvas compartilhado com agentes MCP
  Quero que meu Ctrl+Z só desfaz as minhas ações
  Para não perder o trabalho do agente acidentalmente

  # Comportamento validado contra packages/e2e/test/e2e/history-undo.e2e.test.ts:
  # toasts em pt-BR ("Desfeito: mover", "Nada seu para desfazer…", "Desfeito o seu
  # passo: mover. N passos de agentes mais recentes foram mantidos."), painel com
  # Ctrl+H, filtro "Só meus", menu "Ações do passo" e diálogo destrutivo
  # "Desfazer um passo do <agente>?". O agente BDD conecta como "bdd-agente".
  # Conflito de footprint: Ctrl+Z após passo mais novo no mesmo nó → toast
  # "Não dá para desfazer só este passo…" e nada é desfeito (versão inalterada).

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto com uma conexão de agente MCP ativa

  Cenário: Ctrl+Z desfaz o último passo do humano
    Dado que o humano moveu o nó "plano" com uma seta do teclado
    Quando eu pressiono "Ctrl+Z"
    Então o nó "plano" volta à posição original
    E o toast mostra "Desfeito: mover"

  Cenário: Ctrl+Z nunca desfaz passo de agente
    Dado que o humano moveu o nó "login" com uma seta do teclado
    E que o agente MCP fez 2 alterações no nó "plano"
    Quando eu pressiono "Ctrl+Z"
    Então o nó "login" volta à posição original
    E as alterações do agente no nó "plano" permanecem
    E o toast mostra "2 passos de agentes mais recentes foram mantidos"

  Cenário: Desfazer passo de agente pelo painel pede confirmação
    Dado que o agente MCP fez 1 alteração no nó "plano"
    E que o painel de histórico está aberto
    Quando eu uso o menu do passo do agente e escolho "Desfazer este passo"
    Então um dialog destrutivo de confirmação é exibido
    Quando eu confirmo
    Então o passo do agente é desfeito
    E o passo fica marcado como desfeito no painel

  Cenário: Filtro "Só meus" no painel de histórico
    Dado que o humano moveu o nó "login" com uma seta do teclado
    E que o agente MCP fez 1 alteração no nó "plano"
    E que o painel de histórico está aberto
    Quando eu ativo o filtro "Só meus"
    Então apenas passos do humano são listados

  Cenário: Conflito de footprint bloqueia o undo seletivo
    Dado que o humano moveu o nó "login" com uma seta do teclado
    E que um passo mais novo do agente tocou o mesmo nó
    Quando eu pressiono "Ctrl+Z"
    Então nada é desfeito
    E o toast explica o conflito de footprint
    E o nó "login" permanece como o agente deixou

  # Validado contra duas instâncias reais `paprika serve --team` acopladas ao
  # sidecar loopback de protocolo stdio (ver packages/bdd/src/steps/team.ts).
  Cenário: Alterações de peer de time não viram passos de histórico
    Dado que estou em um workspace compartilhado em team mode
    E que um peer remoto editou um nó
    Quando eu abro o painel de histórico
    Então a edição do peer não aparece como passo de undo