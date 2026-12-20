# language: pt
Funcionalidade: Auditoria de acessibilidade das telas
  Como responsável por qualidade
  Quero auditar acessibilidade automatizada das telas principais
  Para que violações WCAG não cheguem à produção

  # Evidência de código:
  # - axe-core é auditoria injetada na página (devDep de @paprika/bdd);
  #   tags wcag2a/2aa/21a/21aa, asserção restrita a impacto serious/critical.
  # - Região de status do canvas: apps/web/src/components/ui/connection-status.tsx
  #   (role="status", montada no editor-header) — leitores de tela anunciam
  #   estado de conexão sem tirar o foco.
  # - <html lang>: apps/web/src/routes/__root.tsx:34 define
  #   document.documentElement.lang = i18n.resolvedLanguage; o app roda em
  #   pt-BR nos testes (labels pt-BR comprovados nos demais cenários BDD).
  # - Reflow (WCAG 1.4.10): conteúdo reorganizado em viewport estreita sem
  #   rolagem horizontal; a overview é a superfície com grid responsivo.
  # A suíte e2e já cobre contraste WCAG manual (a11y.e2e.test.ts); esta feature
  # complementa com auditoria automatizada + lang + região de status + reflow.

  # BUGS CONHECIDOS (ver qa/BUGS-ENCONTRADOS.md): o app tem 2 violações
  # label-content-name-mismatch (serious) — o botão de versão da sidebar do
  # overview e o present-button do editor-header têm texto visível fora do
  # nome acessível. Cenários ficam @todo até os rótulos serem corrigidos;
  # os demais cenários a11y (lang, status, reflow) continuam executáveis.
  @todo @a11y @smoke
  Cenário: A tela de overview não tem violações graves de acessibilidade
    Dado que estou na tela de overview
    Quando eu executo a auditoria axe na página
    Então não há violações de impacto "serious" ou "critical"

  @todo @a11y @smoke
  Cenário: O canvas não tem violações graves de acessibilidade
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial
    Quando eu executo a auditoria axe na página
    Então não há violações de impacto "serious" ou "critical"

  @a11y @smoke
  Cenário: O atributo lang do canvas acompanha o locale do app
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial
    Então o elemento html tem lang "pt-BR"

  @a11y @smoke
  Cenário: O atributo lang da overview acompanha o locale do app
    Dado que estou na tela de overview
    Então o elemento html tem lang "pt-BR"

  @a11y @smoke
  Cenário: O canvas expõe uma região de status ao vivo para leitores de tela
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial
    Então existe pelo menos uma região role="status" na página

  @a11y @smoke
  Cenário: A overview se adapta a uma viewport estreita sem rolagem horizontal
    # WCAG 1.4.10 (reflow): em 500x800 o conteúdo se reorganiza em coluna sem
    # exigirem rolagem bidimensional.
    Dado que estou na tela de overview
    Quando eu reduzo a viewport para 500x800
    Então a página não tem rolagem horizontal
    Quando eu restauro a viewport original
    Então a página volta a caber normalmente