# language: pt
Funcionalidade: Superfície unificada MCP, batch endurecido, paginação, extensões 2026-07-28 e conveniências
  Como agente MCP conectado ao Paprika v2.3
  Quero operar sobre a superfície unificada de ferramentas com batches atômicos, paginação opaca, SQL somente leitura, resolução de tokens, criação por página e capas vivas
  Para compor e inspecionar documentos com previsibilidade, segurança e reversibilidade completa

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial

  @mcp-v23
  Cenário: Superfície unificada de tools MCP expõe 73 ferramentas com annotations, descrições e rejeita ferramenta inexistente
    Quando o agente consulta a lista de ferramentas via tools/list
    Então tools/list expõe exatamente 73 ferramentas unificadas com annotations completas e descrição em todos os parâmetros
    E ferramentas legadas absorvidas ficam ocultas em tools/list mas continuam compatíveis como aliases
    E chamar uma ferramenta inexistente retorna erro claro no MCP

  @mcp-v23
  Cenário: Batch endurecido via apply_ops e agrupamento openBatch com atomicidade e undo único
    Quando o agente valida um batch apply_ops com dryRun e referências simbólicas
    Então o documento e o histórico permanecem intactos após o dryRun
    Quando o agente envia um batch apply_ops com campo desconhecido que aciona dica estruturada
    Então o batch com erro falha de forma atômica sem aplicar mutações parciais e sugere o campo correto
    Quando o agente executa múltiplas mutações agrupadas no mesmo openBatch com referências simbólicas
    Então get_history expõe o openBatch ativo e o undo via step_history desfaz todas as mutações de uma só vez encerrando o openBatch
    Quando o agente executa um batch apply_ops em modo best_effort com uma operação inválida
    Então as operações válidas são aplicadas com relatório estruturado das falhas

  @mcp-v23
  Cenário: Paginação por cursor opaco e extensões MCP 2026-07-28 (skills, resources, events e tasks)
    Dado que existem múltiplos retângulos e workspaces para percorrer de forma paginada
    Quando o agente percorre find_nodes e list_workspaces usando limit e nextCursor até o fim
    Então todos os itens são percorridos sem duplicação nem perda e cursores inválidos ou de outro filtro são rejeitados
    Quando o agente consulta server/discover e as extensões MCP 2026-07-28 via HTTP
    Então skills, resources, events/poll e validação de capability de tasks respondem conforme o protocolo 2026-07-28

  @mcp-v23
  Cenário: sql_query executa consultas somente leitura isoladas por workspace e recusa mutações SQL
    Dado que o documento possui tokens, páginas, nós e um segundo workspace isolado
    Quando o agente executa consultas SELECT com e sem limit via sql_query
    Então sql_query retorna linhas estruturadas do workspace ativo respeitando truncamento e sem vazar outros workspaces nem tabelas internas
    Quando o agente tenta executar comandos SQL de escrita e PRAGMA destrutivo via sql_query
    Então todas as mutações SQL são recusadas mantendo o documento intacto

  @mcp-v23
  Cenário: create_nodes com pageId alvo e get_nodes com resolve true de tokens computados por modo
    Dado que existem duas páginas no documento e tokens com valores distintos para o modo dark
    Quando o agente cria nós diretamente na segunda página via pageId sem trocar a página ativa
    Então os nós ficam na segunda página e combinações inválidas de pageId são rejeitadas
    Quando o agente consulta os nós via get_nodes sem e com resolve true
    Então get_nodes omite resolved por padrão e com resolve true retorna os estilos computados respeitando o modo dark

  @mcp-v23
  Cenário: Capas live e exportadas via manage_workspace preservam a imagem no round-trip de exportação e importação
    Dado que existe um frame dedicado para capa do workspace
    Quando o agente configura a capa do workspace em modo live via manage_workspace e edita o frame
    Então a capa inicial é servida como PNG e atualiza automaticamente após a edição do frame
    Quando o workspace com capa é exportado e reimportado como um novo workspace
    Então o novo workspace preserva a mesma capa PNG e combinações inválidas ou limpeza de capa funcionam como esperado
