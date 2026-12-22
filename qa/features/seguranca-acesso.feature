# language: pt
@seguranca
Funcionalidade: Segurança de acesso — login, TOTP, setup-link, key-file e tokens de agente

  Como operador de uma instância Paprika protegida por login
  Quero que o primeiro acesso, o bloqueio de login, o TOTP, o key-file e os escopos de agentes tenham comportamento verificável
  Para confiar que credenciais e dados ficam protegidos

  # Cobertura ponta a ponta contra o binário real `server/bin/paprika` (v2.0+):
  #   - setup-link: link de uso único (10 min) + wizard de configuração no navegador;
  #   - lockout / backoff exponencial: 429 Too Many Requests + Retry-After após 5 falhas;
  #   - TOTP RFC 6238 (6 dígitos / 30 s) e rejeição de reuso do código;
  #   - key-file: permissão 0600 e recusa em sobrescrever arquivo existente;
  #   - tokens de agente ppk_... com escopos viewer e commenter no MCP;
  #   - /mcp sem autenticação retorna 401 Bearer; /api/health responde apenas {"ok":true}
  #     e `paprika health` confirma a saúde da instância.

  Cenário: Primeiro acesso via setup-link conclui a configuração
    Quando solicito um setup-link em uma instância com login
    Então recebo um link de uso único com validade de 10 minutos
    E concluo a configuração da senha no navegador

  Cenário: Login errado bloqueia após 5 falhas com backoff
    Quando erra a senha 5 vezes seguidas
    Então o login retorna 429 com backoff crescente

  Cenário: TOTP de 6 dígitos é aceito na janela de 30 segundos
    Dado que a verificação em duas etapas TOTP está ativa na instância
    Quando informo o código TOTP vigente
    Então o segundo fator é aceito
    E o reuso do mesmo código TOTP é rejeitado

  Cenário: key-file nunca sobrescreve um arquivo existente
    Quando rodo key-file com --out apontando para arquivo existente
    Então o comando falha sem sobrescrever o arquivo

  Cenário: Token de agente viewer permite leitura no MCP e recusa escrita
    Dado que criei um token de agente "leitor-bdd" com escopo "viewer"
    Quando o agente autenticado por token chama get_document_outline
    Então a chamada de leitura no MCP é aceita
    Quando o agente autenticado por token tenta chamar create_nodes
    Então a escrita no MCP é recusada pelo escopo "viewer"

  Cenário: Token de agente commenter permite chat e pins e recusa mutação no canvas
    Dado que criei um token de agente "revisor-bdd" com escopo "commenter"
    Quando o agente autenticado por token envia uma mensagem no chat e responde a um pin
    Então as ações de comentário no MCP são aceitas
    Quando o agente autenticado por token tenta chamar create_nodes
    Então a escrita no MCP é recusada pelo escopo "commenter"

  Cenário: MCP sem autenticação retorna 401 enquanto /api/health responde apenas ok
    Quando faço uma requisição sem autenticação ao endpoint MCP
    Então o endpoint MCP responde 401 exigindo Bearer
    Quando consulto o endpoint de health sem autenticação
    Então o endpoint de health responde apenas ok true
    E o comando paprika health confirma que a instância está saudável
