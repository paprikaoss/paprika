# language: pt
Funcionalidade: Agente MCP edita o canvas que o humano vê
  Como agente MCP conectado ao Paprika
  Quero criar e editar nós pelo servidor
  Para que o trabalho apareça no canvas do humano em tempo real

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial
    E que um agente MCP está conectado via HTTP em /mcp

  Cenário: Agente cria nós e o humano vê os nós no canvas
    Quando o agente chama create_nodes com um retângulo nomeado "Card"
    Então o nó "Card" aparece no canvas via WebSocket
    E get_document_outline lista o novo nó
    E a presença do agente (cursor, nome, cor) é exibida no canvas

  Cenário: Batch de criação é um único passo de undo
    Quando o agente chama create_nodes com batch agrupando 5 nós
    E o humano pressiona Ctrl+Z
    Então os 5 nós desaparecem de uma só vez

  Cenário: step_history desfaz a última transação do agente
    Quando o agente chama create_nodes criando um frame "Header"
    E o agente chama step_history com direction "undo"
    Então o frame "Header" é removido
    E o canvas do humano reflete a remoção

  Cenário: Agente ocioso desvanece e release_nodes limpa a presença
    Quando o agente para de chamar ferramentas por 15 segundos
    Então o cursor do agente desvanece no canvas
    Quando o agente chama release_nodes
    Então a presença do agente é limpa imediatamente

  Cenário: Toda tool call move o cursor do agente
    Quando o agente chama uma ferramenta de leitura como find_nodes
    Então o cursor de presença do agente se move no canvas

  Cenário: Agente lê a escada recomendada sem estourar contexto
    Quando o agente chama get_document_outline
    Então a resposta inicia com a linha 'workspace <id> "<nome>"'
    E inclui a linha "renderer:" indicando wasm ou dom
    E inclui o próximo espaço livre da página
