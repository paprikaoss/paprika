# language: pt
Funcionalidade: Agente MCP edita o canvas que o humano vê
  Como agente MCP conectado ao Paprika
  Quero criar e editar nós pelo servidor
  Para que o trabalho apareça no canvas do humano em tempo real

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial

  @mcp @smoke
  Cenário: Agente cria nós e o humano vê os nós no canvas
    Quando o agente chama create_nodes com um retângulo nomeado "Card BDD"
    Então o nó "Card BDD" aparece no canvas
    E get_document_outline lista o nó "Card BDD"

  @mcp @smoke
  Cenário: Batch de criação é um único passo de undo
    Quando o agente chama create_nodes com batch agrupando 5 retângulos
    E o agente chama step_history com direction "undo"
    Então os 5 retângulos desaparecem de uma só vez

  @mcp @smoke
  Cenário: step_history desfaz a última transação do agente
    Quando o agente chama create_nodes criando um frame "Header BDD"
    E o agente chama step_history com direction "undo"
    Então o frame "Header BDD" é removido do canvas

  @mcp @smoke
  Cenário: Agente lê a escada recomendada sem estourar contexto
    Quando o agente chama get_document_outline
    Então a resposta inicia com a linha 'workspace <id> "<nome>"'
    E inclui a linha "renderer:" indicando wasm ou dom

  @mcp @smoke
  Cenário: Agente ocioso desvanece e release_nodes limpa a presença
    # AGENT_IDLE_MS=15s e ticker de 2s reavaliando o idle (apps/web/src/adapters/canvas-collab.ts).
    Dado que o agente chamou uma ferramenta com alvo, como get_nodes
    Quando o agente para de chamar ferramentas por 15 segundos
    Então o cursor do agente desvanece no canvas
    Quando o agente chama release_nodes
    # release_nodes limpa a presença no servidor (server/internal/server/presence_release_test.go).
    Então a presença do agente é limpa imediatamente

  # Evidência de código (server/internal/server/presence.go, PresenceTargets): o cursor de canvas
  # só é desenhado para tool calls com alvo de nó — structured.created ou as chaves ids/id/rootId/
  # componentId/within/parentId nos args. find_nodes (busca por texto) reporta presença, mas sem
  # alvo, então não move o cursor; o cenário usa get_nodes, que tem alvo via "ids".
  @mcp @smoke
  Cenário: Toda tool call com alvo move o cursor de presença do agente
    Quando o agente chama uma ferramenta de leitura com alvo, como get_nodes, em dois nós diferentes
    Então o cursor de presença do agente se move no canvas
