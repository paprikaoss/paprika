# language: pt
@seguranca @todo
Funcionalidade: Segurança de acesso — login, TOTP, setup-link e key-file

  Como operador de uma instância Paprika protegida por login
  Quero que o primeiro acesso, o TOTP e a chave de recuperação tenham comportamento verificável
  Para confiar que credenciais e dados ficam protegidos

  # ESTES CENÁRIOS AINDA NÃO TÊM STEPS (tag @todo — excluídos do run por
  # `--tags "not @todo and not @todo-ui"`). Motivos e procedimento manual:
  # qa/DESKTOP-QA.md, seção "Segurança de acesso (procedimento manual)".
  #
  # Cobertura automatizada existente (testes Go de peça):
  #   server/cmd/paprika/login_test.go, cli_auth_test.go, setuplink_test.go,
  #   mcpauth_test.go, access_test.go, encrypted_test.go, keystore/, internal/totp/.
  #
  # Regras verificadas (qa/REGRAS-EXTRAIDAS.json, área Segurança):
  #   - bind 127.0.0.1 + validação de Host/Origin;
  #   - Argon2id (t=3, 64 MiB, p=4) para a senha;
  #   - lockout 423 + backoff após 5 falhas; cookie 24h/7d;
  #   - TOTP 6 dígitos / 30 s;
  #   - setup-link: link de uso único (10 min) / janela loopback 30 min (Docker);
  #   - tokens ppk_... com escopos viewer/commenter/editor;
  #   - key-file: senha ou código de recuperação interativo; --out 0600, nunca
  #     sobrescreve; serve --login --key-file sobe destravado (navegador pede senha).

  Cenário: Primeiro acesso via setup-link conclui a configuração
    # setup-link imprime um link de uso único; o navegador abre a configuração
    # inicial e a senha é definida (Argon2id). Interativo — ver DESKTOP-QA.md.
    Quando solicito um setup-link em uma instância com login
    Então recebo um link de uso único com validade de 10 minutos
    E concluo a configuração da senha no navegador

  Cenário: Login errado bloqueia após 5 falhas com backoff
    # 423 Locked + backoff; contagem por origem. Verificado em login_test.go.
    Quando erra a senha 5 vezes seguidas
    Então o login retorna 423 com backoff crescente

  Cenário: TOTP de 6 dígitos é aceito na janela de 30 segundos
    # internal/totp — verificação com tolância de relógio documentada no código.
    Quando informo o código TOTP vigente
    Então o segundo fator é aceito

  Cenário: key-file nunca sobrescreve um arquivo existente
    # Interativo (prompt de senha/código de recuperação) — sem como automatizar
    # via CLI; procedimento em DESKTOP-QA.md.
    Quando rodo key-file com --out apontando para arquivo existente
    Então o comando falha sem sobrescrever o arquivo