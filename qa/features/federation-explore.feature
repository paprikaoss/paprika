# language: pt
@federation @cli
Funcionalidade: Federation, Explore opt-in e pacotes assinados .paprika-lib

  Como dono de uma instância Paprika
  Quero que Federation e Explore comecem desligados, exijam consentimento explícito humano e validem assinaturas de pacotes .paprika-lib
  Para manter a instância isolada por padrão e proteger meu ambiente contra conteúdo externo adulterado ou não autorizado

  # Cobertura ponta a ponta contra o binário real `server/bin/paprika` (RF-09 / Gap G7, ADR 0020 & ADR 0028):
  #   - Em v2.0 (ADR 0028), Federation e Explore são 100% opt-in via consentimento humano persistido no SQLite
  #     (sem env vars PAPRIKA_FEDERATION=off / PAPRIKA_EXPLORE=off); enquanto desligados, rotas HTTP respondem
  #     409 {"off":true} e tools MCP (`search_explore`, `follow_library`) retornam erro explícito;
  #   - Tokens de agente (`Authorization: Bearer ppk_...`) são recusados com 403 em consentimento e configuração;
  #     consentimento exige `understood: true` (422) e versão atual do texto (409), e cada recurso é independente;
  #   - Configuração do listener de federação exige `https://` público e loopback sem `PAPRIKA_BIND_INTERNAL=1`,
  #     liberando `0.0.0.0:4778` com `PAPRIKA_BIND_INTERNAL=1`;
  #   - Pacote `.paprika-lib` assinado (ed25519 + SHA-256): `paprika lib export`/`import` e MCP `install_library`
  #     marcam conteúdo externo como `readOnly: true` e `untrusted: true`; pacote adulterado ou assinado por outra
  #     chave sem rotação é rejeitado na CLI e no MCP.

  Cenário: Federation e Explore começam desligados e bloqueiam API e MCP até consentimento humano
    Dado que iniciei uma instância isolada com login para testar comunidade
    Quando consulto as superfícies de Federation e Explore sem consentimento
    Então o estado de comunidade indica ambos desligados e as rotas HTTP respondem 409
    E as ferramentas MCP de Federation e Explore são recusadas enquanto desligadas
    E a CLI recusa ativar o consentimento sem a frase exata de aceite

  Cenário: Token de agente não pode ativar consentimento nem alterar configurações de comunidade
    Dado que iniciei uma instância isolada com login para testar comunidade
    Quando um agente autenticado por token tenta ativar Federation, Explore ou alterar configuração
    Então todas as tentativas com token de agente são recusadas com 403
    E a validação humana recusa consentimento sem confirmação ou com versão antiga do texto

  Cenário: Consentimento humano é independente por recurso e desligar revoga imediatamente
    Dado que iniciei uma instância isolada com login para testar comunidade
    Quando o dono aceita apenas o consentimento de Federation
    Então Federation fica ativo enquanto Explore permanece desligado e bloqueado
    Quando o dono desliga Federation e depois liga e desliga Explore
    Então cada desligamento bloqueia imediatamente a superfície correspondente

  Cenário: Listener de federação exige HTTPS público e loopback sem PAPRIKA_BIND_INTERNAL
    Dado que iniciei uma instância isolada com login para testar comunidade
    Quando tento salvar configuração de federação com HTTP puro ou bind não-loopback
    Então a configuração inválida é recusada com 422 e o bind loopback HTTPS é aceito
    Quando inicio outra instância com PAPRIKA_BIND_INTERNAL ativo
    Então o endereço de escuta não-loopback 0.0.0.0:4778 passa a ser aceito

  Cenário: Pacote .paprika-lib assinado é exportado e importado como biblioteca externa somente leitura
    Dado que publiquei uma biblioteca local e exportei o pacote assinado ".paprika-lib"
    Quando importo o pacote assinado em outro banco pela CLI e pelo MCP install_library
    Então a CLI importa como biblioteca externa não reexportável
    E o MCP marca a biblioteca instalada como somente leitura e untrusted

  Cenário: Pacote .paprika-lib adulterado ou assinado por outra chave sem rotação é rejeitado
    Dado que publiquei uma biblioteca local e exportei o pacote assinado ".paprika-lib"
    Quando adultero bytes do pacote e gero outro pacote assinado por uma chave desconhecida
    Então tanto a CLI quanto o MCP rejeitam o pacote adulterado
    E o pacote de chave desconhecida é rejeitado sem rotação tanto na CLI quanto no MCP
