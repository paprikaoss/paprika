# language: pt
Funcionalidade: Overview de workspaces
  Como usuário do Paprika
  Quero gerenciar meus workspaces na tela de overview
  Para abrir, renomear, organizar e excluir documentos com segurança

  # Divergência docs↔código (achado de QA, 2026-12-18):
  # docs/en-US/canvas.md:15 diz "Click a card to select it, or double-click (or press Enter)
  # to open", mas o comportamento atual (canvas.e2e.test.ts:1138) abre com UM clique.
  # Specs abaixo seguem o comportamento observável; a doc precisa ser corrigida.

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que existem workspaces no banco

  @overview @smoke
  Cenário: Um clique no card abre o workspace no canvas
    Dado que estou na tela de overview
    Quando eu clico no card do workspace "Demo Paprika"
    Então o canvas abre em /w/<workspaceId>

  @overview @smoke
  Cenário: F2 renomeia o workspace focado
    Dado que estou na tela de overview
    E que o card do workspace "Demo Paprika" está focado
    Quando eu pressiono F2
    E eu digito "Demo renomeado" e confirmo
    Então o card mostra "Demo renomeado"
    E a API lista o workspace com o novo nome

  @overview @smoke
  Cenário: Delete exige confirmação digitando o nome
    Dado que existe um workspace "Para apagar"
    E que estou na tela de overview
    E que o card do workspace "Para apagar" está focado
    Quando eu pressiono Delete no card focado
    Então um diálogo de confirmação é exibido
    Quando eu cancelo
    Então o workspace continua existindo
    Quando eu repito Delete e digito o nome para confirmar
    Então o workspace é excluído

  @overview @smoke
  Cenário: Workspace único não pode ser excluído
    Dado que existe um único workspace no banco
    Quando tento excluí-lo pela API via DELETE /api/workspaces/<id>
    Então a operação é recusada com 409

  @overview @smoke
  Cenário: Import atômico nunca deixa workspace órfão
    Dado que envio uma importação SVG inválida para POST /api/workspaces/import
    Então a importação falha com 400
    E nenhum workspace parcial é criado no banco

  @overview @smoke
  Cenário: Filtro All/Favorites/Archived
    Dado que estou na tela de overview
    Dado que há workspaces favoritos e arquivados
    Quando eu ativo o filtro de workspaces "Favorites"
    Então apenas os workspaces favoritados são exibidos
    Quando eu ativo o filtro de workspaces "Archived"
    Então apenas os workspaces arquivados são exibidos

  # Servidor isolado com banco SQLite em texto puro onde um segundo workspace tem
  # nó de imagem referenciando asset inexistente ($gone), reproduzindo a corrupção
  # coberta por server/internal/server/store_invalid_test.go no navegador real.
  @overview
  Cenário: Workspace danificado mostra card Damaged com menu restrito
    Dado que um workspace está com o documento corrompido
    Então o card exibe o estado "Damaged" com preview de erro
    E abrir e drag-and-drop ficam desabilitados
    E o menu restrito oferece Export stored JSON, Archive/Restore e Delete

  @overview
  Cenário: delete_workspace via MCP exige token de uso único escopado e protege o último workspace
    Dado que existe um workspace "Workspace descartável"
    Quando o agente solicita delete_workspace sem token para "Workspace descartável"
    Então o MCP devolve um token de confirmação de uso único e mantém o workspace
    Quando o agente tenta reutilizar esse token em outro workspace
    Então a exclusão com token de outro escopo é recusada
    Quando o agente confirma delete_workspace com o token emitido
    Então o workspace "Workspace descartável" é excluído e reutilizar o token falha
    Quando o agente tenta excluir o único workspace restante via MCP
    Então a exclusão do último workspace via MCP é recusada

  @overview
  Cenário: set_workspace_cover aceita imagem PNG válida e rejeita SVG
    Quando o agente define uma imagem PNG válida como capa do workspace ativo via set_workspace_cover
    Então a capa do workspace é gravada e servida como image/png
    Quando o agente tenta definir um SVG como capa do workspace ativo via set_workspace_cover
    Então o MCP recusa o SVG como capa
