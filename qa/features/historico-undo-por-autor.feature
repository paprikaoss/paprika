# language: pt
@todo
Funcionalidade: Histórico e undo por autor
  Como designer trabalhando em um canvas compartilhado com agentes MCP
  Quero que meu Ctrl+Z só desfaz as minhas ações
  Para não perder o trabalho do agente acidentalmente

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto com uma conexão de agente MCP ativa

  Cenário: Ctrl+Z desfaz o último passo do humano naquela aba
    Dado que o humano moveu um retângulo 50px para a direita
    Quando eu pressiono Ctrl+Z
    Então o retângulo volta à posição original
    E o toast mostra "Undone" com o rótulo do passo

  Cenário: Ctrl+Z nunca desfaz passo de agente
    Dado que o humano moveu um retângulo
    E que o agente MCP criou um elipse por cima
    Quando eu pressiono Ctrl+Z
    Então o elipse do agente permanece no canvas
    E apenas o movimento do humano é desfeito

  Cenário: Desfazer passo de agente pelo painel pede confirmação
    Dado que o painel de histórico (Ctrl+H) está aberto
    E que há um passo do agente na lista
    Quando eu uso o menu do passo do agente e escolho Undo
    Então um dialog destrutivo de confirmação é exibido
    Quando eu confirmo
    Então o passo do agente é desfeito
    E o passo entra na lista de redo marcado com quem desfez

  Cenário: Filtro "Only mine" no painel de histórico
    Dado que há passos do humano e do agente no histórico
    Quando eu ativo o filtro "Only mine"
    Então apenas passos do humano são listados

  Cenário: Conflito de footprint bloqueia o undo seletivo
    Dado que o humano moveu um nó
    E que um passo mais novo de outro autor tocou o mesmo nó
    Quando eu tento desfazer o meu passo pelo painel
    Então o resultado é "conflict"
    E o nó permanece como está

  Cenário: Alterações de peer de time não viram passos de histórico
    Dado que estou em um workspace compartilhado em team mode
    E que um peer remoto editou um nó
    Quando eu abro o painel de histórico
    Então a edição do peer não aparece como passo de undo
