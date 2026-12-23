# language: pt
@distribuicao @cli
Funcionalidade: Distribuição, hardening e CLI de documentos

  Como operador de uma instância Paprika em ambiente local ou container
  Quero que proteção contra DNS rebinding, bind não-loopback, confinamento de importação, encerramento gracioso e comandos de CLI funcionem com garantias verificáveis
  Para operar e distribuir a instância com segurança

  # Cobertura ponta a ponta contra o binário real `server/bin/paprika` (RF-12 / Gap G9, ADR 0028):
  #   - DNS rebinding: Host/Origin estrangeiros ou porta divergente retornam 403; loopback retorna 200 com headers de hardening;
  #   - Bind não-loopback (0.0.0.0): login de owner e criptografia SQLite permanecem sempre ativos em v2.0;
  #     key-file recusa permissão frouxa (0644) e instância ainda não configurada;
  #   - PAPRIKA_IMPORT_DIRS: confina leitura local por caminho no MCP e bloqueia fora da pasta, traversal (..) e symlink;
  #   - SIGTERM: encerramento gracioso com exit code 0 em menos de 3s, checkpoint limpo do WAL e persistência após reinício;
  #   - CLI import/list/export: round-trip preserva os nós do documento; `paprika mcp` exige PAPRIKA_AGENT_TOKEN.

  Cenário: Proteção contra DNS rebinding bloqueia Host e Origin estrangeiros e aceita loopback
    Dado que iniciei uma instância isolada do servidor para testes de distribuição
    Quando envio requisições HTTP com Host estrangeiro, Origin estrangeiro e porta divergente
    Então todas as requisições com Host ou Origin fora do loopback recebem 403
    E uma requisição de loopback recebe 200 com cabeçalhos de hardening

  Cenário: Bind não-loopback mantém login obrigatório e key-file recusa permissão frouxa
    Quando inicio o servidor com bind não-loopback em uma instância nova
    Então a API permanece bloqueada para acesso anônimo e recusa Host estrangeiro
    E o servidor recusa arquivo de chave com permissão frouxa ou instância não configurada

  Cenário: PAPRIKA_IMPORT_DIRS confina importação por caminho local e bloqueia traversal
    Dado que iniciei uma instância com PAPRIKA_IMPORT_DIRS restrito a uma pasta permitida
    Quando o agente importa uma imagem de dentro da pasta permitida
    Então a importação local da pasta permitida conclui com sucesso
    Quando o agente tenta importar imagens de fora da pasta, por traversal e por symlink
    Então todas as tentativas fora de PAPRIKA_IMPORT_DIRS são recusadas

  Cenário: Encerramento gracioso por SIGTERM fecha o banco e preserva dados ao reiniciar
    Dado que iniciei uma instância persistente e gravei o nó "Persistência SIGTERM"
    Quando envio SIGTERM ao processo do servidor
    Então o servidor encerra com código 0 em menos de 3 segundos sem WAL pendente
    Quando reinicio o servidor no mesmo banco cifrado
    Então o nó "Persistência SIGTERM" sobrevive ao reinício e paprika health confirma saúde

  Cenário: Round-trip via CLI paprika import, list e export preserva os nós do documento
    Quando faço o round-trip completo de import, list e export via CLI com o documento de demonstração
    Então o documento listado e reimportado preserva todos os nós originais

  Cenário: Proxy CLI paprika mcp exige PAPRIKA_AGENT_TOKEN
    Quando executo paprika mcp sem PAPRIKA_AGENT_TOKEN definido
    Então o comando paprika mcp falha orientando a definir PAPRIKA_AGENT_TOKEN
