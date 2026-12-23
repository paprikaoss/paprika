# language: pt
@colaboracao
Funcionalidade: Colaboração em time — convites, papéis, cap de agentes e sincronização
  Como membro de um time no Paprika
  Quero compartilhar workspaces com convites controlados, papéis e limites para agentes
  Para colaborar com segurança sem perder controle sobre quem pode editar o canvas

  # Cobertura ponta a ponta contra o binário real `server/bin/paprika serve --team`
  # acoplado a um sidecar loopback de protocolo stdio (`PAPRIKA_SYNC`), sem rede
  # externa e sem depender do binário Rust `paprika-sync` no job `bdd` da CI:
  #   - criação de time, compartilhamento de workspace, emissão/inspeção/revogação
  #     de convites `paprika://join/...` com papel e expiração (e recusa após revogação);
  #   - enforcement de papel `viewer` em workspace compartilhado (bloqueia HTTP e MCP
  #     citando o papel) preservando escrita em workspace local não compartilhado;
  #   - enforcement de papel `commenter` em workspace compartilhado (permite pins e chat
  #     via HTTP e MCP, bloqueia mutações de canvas e rename citando o papel);
  #   - cap de agentes por membro (`PUT /api/team/agents/cap`), interação com escopos
  #     de token `ppk_...`, bloqueio de alteração por agente e liberação do cap;
  #   - sincronização entre dois peers (edições de canvas e chat convergem entre instâncias).

  Cenário: Criar time, compartilhar workspace e revogar convite impede entrada
    Dado que "Ana" iniciou o Paprika em modo time com o workspace "demo"
    Quando "Ana" cria o time "Estúdio Norte" e compartilha o workspace ativo
    E "Ana" emite um convite com papel "viewer" e validade de 900 segundos
    Então o link de convite segue o formato paprika://join com papel "viewer" e expiração futura
    Quando "Bruno" inspeciona o convite emitido por "Ana"
    Então a prévia do convite exibe o time "Estúdio Norte" como válido
    Quando "Ana" revoga todos os convites ativos do time
    E "Bruno" tenta entrar no time com o convite revogado
    Então a entrada no time é recusada informando convite revogado

  Cenário: Papel viewer bloqueia escrita no workspace compartilhado e preserva workspace local
    Dado que "Ana" compartilhou o workspace "demo" no time "Estúdio Norte" com "Bruno" como "viewer"
    Quando "Bruno" abre o workspace compartilhado no time
    Então a escrita HTTP no canvas de "Bruno" é recusada com 403 citando "viewer"
    E criar pin e enviar chat por HTTP em "Bruno" também são recusados com 403 citando "viewer"
    E um agente MCP "editor" conectado em "Bruno" consegue ler o outline mas tem create_nodes recusado citando "viewer"
    Quando "Bruno" abre seu workspace local não compartilhado
    Então "Bruno" consegue editar o workspace local por HTTP e pelo agente MCP

  Cenário: Papel commenter permite pins e chat e bloqueia mutações no canvas compartilhado
    Dado que "Ana" compartilhou o workspace "demo" no time "Estúdio Norte" com "Bruno" como "commenter"
    Quando "Bruno" abre o workspace compartilhado no time
    Então "Bruno" consegue criar pin e enviar mensagem de chat por HTTP e pelo MCP
    E a escrita HTTP no canvas e a renomeação do workspace em "Bruno" são recusadas com 403 citando "commenter"
    E um agente MCP "editor" conectado em "Bruno" tem create_nodes recusado citando "commenter"

  Cenário: Cap de agentes por membro limita agentes abaixo do papel e respeita tokens
    Dado que "Ana" iniciou o Paprika em modo time com o workspace "demo"
    E "Ana" cria o time "Estúdio Norte" e compartilha o workspace ativo
    Quando "Ana" define o cap de agentes da instância para "commenter"
    Então o status do time reporta agentCap "commenter"
    E um agente sem token tem escrita no canvas recusada com 403 pelo cap "commenter"
    E "Ana" como humana continua podendo editar o workspace compartilhado
    E um token de agente "revisor-cap" com escopo "viewer" em "Ana" tem escrita recusada citando "viewer"
    E o agente não consegue alterar o cap de agentes via API
    Quando "Ana" remove o cap de agentes da instância
    Então o status do time reporta agentCap vazio e o agente sem token volta a editar o canvas

  Cenário: Edições de canvas e mensagens de chat sincronizam entre dois peers do time
    Dado que "Ana" compartilhou o workspace "demo" no time "Estúdio Norte" com "Bruno" como "editor"
    Quando "Bruno" abre o workspace compartilhado no time
    E "Bruno" altera o nó "login" no workspace compartilhado e envia uma mensagem no chat
    Então "Ana" recebe a alteração no nó "login" e a mensagem de chat de "Bruno"
