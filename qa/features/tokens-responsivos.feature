# language: pt
Funcionalidade: Tokens computados, cópia entre workspaces, escalas e frames responsivos (RF-03)
  Como designer ou agente MCP usando o Paprika
  Quero usar tokens computados calc() e color-mix(), copiar tokens entre workspaces, escalar tokens em instâncias e configurar frames responsivos com @container
  Para que sistemas de design dinâmicos e layouts adaptativos funcionem de ponta a ponta no canvas e no código exportado

  # Evidência de código:
  # - PR #723: packages/core/src/tokenExpr.ts, packages/core/src/tokenCopy.ts,
  #   server/internal/core/tokenexpr.go, server/internal/server/tokens_copy.go,
  #   server/internal/server/http.go (GET /api/workspaces/:id/tokens),
  #   apps/web/src/components/frontends/design-system/copy-tokens-dialog.tsx.
  # - PR #725: packages/core/src/component.ts (scaleGeometry com resolução de $tokens),
  #   server/internal/core/scale_tokens_test.go.
  # - PR #727: packages/core/src/responsive.ts, server/internal/core/responsive.go,
  #   server/internal/core/render.go, server/internal/core/exporttailwind.go,
  #   apps/web/src/components/frontends/properties-panel/sections/responsive-section.tsx.
  #
  # Achados de QA (PR #727):
  # 1. server/internal/core/derived.go:404-412 (fast path incremental
  #    derivedScope.webSemanticsError) compara n.Num("minWidth") > n.Num("maxWidth")
  #    sem resolver $tokens nem inspecionar regras em n.Arr("responsive"), diferentemente
  #    de ops.go:2691-2706 (caminho completo). A validação abaixo cobre os invariantes
  #    rejeitados no servidor vivo (breakpoint <= 0, token de cor em minWidth e
  #    responsive.maxWidth, e minWidth > maxWidth numérico no frame).
  # 2. apps/web/src/components/frontends/canvas/render-index.ts:26-41 trata "width"
  #    como OWN_ONLY em reachesDescendants mesmo para frames com regras responsive,
  #    então ao redimensionar via WS o frame atualiza flex-direction ao vivo, mas os
  #    overrides de filhos (fontSize/display:none) só refletem no DOM após remount/reload
  #    (enquanto get_bounds e export_code refletem imediatamente).

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial

  @responsivo
  Cenário: Tokens computados calc() e color-mix() resolvem no canvas, nos modos e no export com variáveis CSS
    Quando o agente define tokens computados calc e color-mix com modo "dark"
    E o agente cria cartões claro e escuro usando esses tokens computados
    Então get_nodes com resolve retorna os valores computados para os modos claro e escuro
    E os cartões renderizam no canvas com raio, gap e padding resolvidos pelos tokens calc
    Quando eu abro a página fixa "Design system" no painel de páginas
    Então a página "Design system" exibe os tokens computados "space.md" e "accent.soft" com o modo "dark"
    Quando o agente exporta o cartão claro em HTML com variáveis CSS
    Então o HTML exportado preserva as expressões CSS calc e color-mix com referências var

  @responsivo
  Cenário: Expressões calc() e color-mix() cíclicas ou inválidas são rejeitadas por set_tokens
    Quando o agente tenta registrar tokens com calc cíclico, divisão por zero, unidade inválida e color-mix inválido
    Então todas as definições inválidas de tokens computados são recusadas com erro
    E nenhum dos tokens computados inválidos é gravado no documento

  @responsivo
  Cenário: Copiar tokens entre workspaces preserva expressões, modos e metadados e permite desfazer no destino
    Dado que o agente preparou o workspace origem "Kit Origem Tokens" com tokens computados e modo "dark" e o destino "App Destino Tokens" com conflito em "bg"
    Então o endpoint de pacote de tokens do workspace origem devolve o TokenBundle portátil
    Quando o agente copia tokens do workspace origem para o destino sem sobrescrever conflitos
    Então a cópia ignora "bg", copia os demais tokens e o modo "dark" preservando metadados
    Quando o agente copia novamente o token "bg" para o destino com sobrescrita habilitada
    Então o token "bg" e seu modo "dark" são sobrescritos no workspace destino
    Quando o agente desfaz as cópias de tokens no workspace destino via step_history
    Então o workspace destino volta ao estado anterior com "bg" preservado e sem os tokens copiados

  @responsivo
  Cenário: Importar tokens de outro workspace pela página Design system respeita conflitos e permite sobrescrever
    Dado que existe outro workspace "Kit UI Tokens" com tokens computados e modo "dark" e o workspace atual já define "bg"
    Quando eu abro a página fixa "Design system" no painel de páginas
    E eu importo os tokens do workspace "Kit UI Tokens" pelo diálogo sem sobrescrever conflitos
    Então os novos tokens computados e o modo "dark" passam a existir no workspace atual preservando o valor local de "bg"

  @responsivo
  Cenário: Instâncias escaladas de componente com tokens de tamanho calculam geometria e reescalam quando o token muda
    Dado que o agente configurou tokens de tamanho com modo "compact" e um componente mestre usando esses tokens
    Quando o agente instancia o componente mestre com escala 2 no modo base e no modo "compact"
    Então as instâncias escaladas calculam dimensões, borda, gap, padding e fontSize multiplicados por 2 no documento e no canvas
    Quando o agente altera o token de fonte "$sz.fs" para 20
    Então o texto da instância escalada no modo base é reescalado automaticamente para fontSize 40

  @responsivo
  Cenário: Frame responsivo com tokens container e breakpoint alterna layout e visibilidade ao redimensionar e reverte no undo
    Dado que o agente configurou tokens container e breakpoint e validou as restrições de bounds inválidos
    Quando o agente cria o frame responsivo "respBoard" com largura 1000 e regra mobile abaixo de "$bp.mobile"
    Então na largura desktop 1000 o frame "respBoard" exibe layout em linha, contêiner "board" e o filho "respSide" visível
    Quando o agente redimensiona o frame "respBoard" para largura 500 atravessando o breakpoint
    Então na largura mobile 500 o frame "respBoard" alterna para coluna, ajusta o título para 18px, estica "respHero" e oculta "respSide"
    Quando o agente desfaz o redimensionamento do frame responsivo via step_history
    Então o frame "respBoard" volta para largura 1000 em linha com "respSide" visível novamente

  @responsivo
  Cenário: Exportação de frame responsivo em HTML, React e Tailwind emite container-type e regras @container fiéis
    Dado que o agente configurou tokens container e breakpoint e criou o frame responsivo "respBoard"
    Quando o agente exporta o frame responsivo "respBoard" nos formatos HTML, React e Tailwind
    Então o export HTML do frame responsivo declara container-type, limites do contêiner e regra @container para 640px
    E o export React do frame responsivo exporta responsiveCss com @container e atributos do contêiner
    E o export Tailwind do frame responsivo declara @container nomeado e exporta responsiveCss
