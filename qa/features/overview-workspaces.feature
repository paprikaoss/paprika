# language: pt
Funcionalidade: Overview de workspaces
  Como usuário do Paprika
  Quero gerenciar meus workspaces na tela de overview
  Para abrir, renomear, organizar e excluir documentos com segurança

  Contexto:
    Dado que o servidor Paprika está rodando
    E que existem workspaces de teste no banco

  Cenário: Duplo clique abre o workspace no canvas
    Dado que estou na tela de overview
    Quando eu dou duplo clique em um workspace
    Então o canvas abre em /w/<workspaceId>

  Cenário: F2 renomeia o workspace focado
    Dado que estou na tela de overview
    E que um card de workspace está focado
    Quando eu pressiono F2
    Então o campo de renome entra em edição
    Quando eu digito um novo nome e confirmo
    Então o card mostra o novo nome

  Cenário: Delete exige confirmação antes de excluir
    Dado que estou na tela de overview
    E que um card de workspace está focado
    Quando eu pressiono Delete
    Então um diálogo de confirmação é exibido
    Quando eu cancelo
    Então o workspace continua existindo
    Quando eu repito Delete e confirmo
    Então o workspace é excluído

  Cenário: Workspace único não pode ser excluído
    Dado que existe um único workspace no banco
    Quando tento excluí-lo pelo overview ou pela API
    Então a operação é recusada com 409

  Cenário: Filtro All/Favorites/Archived
    Dado que há workspaces favoritos e arquivados
    Quando eu ativo o filtro "Favorites"
    Então apenas os workspaces favoritados são exibidos
    Quando eu ativo o filtro "Archived"
    Então apenas os workspaces arquivados são exibidos

  Cenário: Workspace danificado mostra card Damaged com menu restrito
    Dado que um workspace está com o documento corrompido
    Então o card exibe o estado "Damaged" com preview de erro
    E abrir e drag-and-drop ficam desabilitados
    E o menu restrito oferece Export stored JSON, Archive/Restore e Delete

  Cenário: Import atômico nunca deixa workspace órfão
    Dado que envio um arquivo .paprika.json corrompido para POST /api/workspaces/import
    Então a importação falha
    E nenhum workspace parcial é criado no banco
