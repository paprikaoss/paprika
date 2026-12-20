# language: pt
Funcionalidade: Superfícies da release 2.0 com cobertura dedicada
  Como responsável por qualidade
  Quero cobrir as superfícies lançadas na 2.0.0 que não tinham teste dedicado
  Para que regressões dessas funcionalidades sejam detectadas antes da release

  # Entradas do CHANGELOG 2.0.0 (2026-12-18):
  # - PAP-A-090 (#666): modo foco (Ctrl+\), passo de nudge configurável
  #   (popover paprika.nudge) e cores da seleção (replace em lote).
  # - PAP-A-094/053/054 (#665): combine_paths na UI, mapeamento flex-grow →
  #   layoutGrow e controle Grow no inspetor.
  # - #668: about:srcdoc nos previews do app desktop.
  # - ADR 0026 (#664): Vulkan nativo no Linux desktop.
  # Evidência de código: server/contract/mcp.json (combine_paths: {ids,
  # operation, id}; resultado é um path), packages/core/src/style.ts
  # (layoutGrow), apps/web/src/editor/regions/stage.tsx (focusMode, pill de
  # saída), apps/web/src/components/frontends/zoom-bar/zoom-bar.tsx
  # (NudgeStepPopover, nudge-step-trigger), properties-panel/sections/
  # selection-colors-section.tsx (selection-color-row, ColorValueField).
  # Cobertura já existente: testes unitários do popover de nudge em
  # zoom-bar.test.tsx; testes Go de boolean em server/internal/core/
  # boolean_test.go. Estes cenários provam a fiação de ponta a ponta.

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial

  @g4 @mcp @smoke
  Cenário: combine_paths une dois retângulos sobrepostos em um único path
    Quando o agente cria dois retângulos sobrepostos "União A" e "União B"
    E o agente chama combine_paths com operation "union"
    Então resta um único nó do tipo "path"
    E get_document_outline não lista mais os retângulos originais
    Quando o agente chama step_history com direction "undo"
    Então os dois retângulos voltam ao canvas

  @g4 @mcp @smoke
  Cenário: layoutGrow faz o filho ocupar o espaço restante do frame
    Quando o agente cria um frame row "Linha grow" com dois filhos de 100px e layoutGrow 1 no segundo
    Então o filho com layoutGrow mede 300px de largura
    Quando o agente define layoutGrow 0 no filho com layoutGrow
    Então o filho com layoutGrow mede 100px de largura

  @g4 @smoke
  Cenário: Modo foco colapsa a interface e mostra o pill de saída
    # stage.tsx:238-263 — com focusMode o StageToolbar é desmontado e um pill
    # com o atalho de saída aparece; o canvas continua montado (não desmonta).
    Quando eu pressiono "Control+barra"
    Então o pill "Modo foco" aparece com o botão "Sair"
    E o canvas continua montado
    Quando eu pressiono "Control+barra"
    Então o pill "Modo foco" desaparece

  @g4 @smoke
  Cenário: O passo de nudge configurável vale para as setas
    # NudgeStepPopover (zoom-bar.tsx) grava o passo no editor-store (paprika.nudge)
    # e as setas do canvas leem o passo configurado (selection-ops.ts nudgePlan).
    # O cenário default (1px/Shift 10px) já está em editor-atalhos-canvas.feature;
    # aqui prova-se que o valor configurado é o usado de fato.
    Dado que o nó "plano" está selecionado
    Quando eu defino o passo pequeno de nudge como 5
    E eu pressiono a seta direita uma vez
    Então o nó se move 5px para a direita

  @g4 @smoke
  Cenário: O painel de cores da seleção substitui a cor em lote
    # selection-colors-section.tsx agrega as cores da seleção e substitui em
    # lote (replaceSelectionColorOps); multi-seleção segue canvas.e2e.test.ts
    # (modo "Selecionar" + Ctrl+clique nas camadas → multi-panel).
    Quando o agente cria dois retângulos "Cor 1" e "Cor 2" com fill "#339966"
    E eu entro no modo seleção e seleciono os dois nós pelas camadas
    Então o painel mostra a seção "Cores da seleção" com "2 usos"
    Quando eu substituo a cor por "#ff0000"
    Então os dois retângulos ficam com fill "#ff0000"
    Quando o agente chama step_history com direction "undo"
    Então os dois retângulos voltam a ser "#339966"

  # Superfícies exclusivas do app desktop (Tauri): não executáveis headless
  # neste ambiente; seguem manuais como o cenário Damaged do overview.
  @todo @g4
  Cenário: Previews srcdoc renderizam no app desktop
    # #668: is_allowed_navigation em apps/desktop/src-tauri permite
    # about:srcdoc para os iframes sandboxed dos previews de componentes.
    # Manual: app desktop > Design system > preview de componente.
    Dado que o app desktop roda em Linux ou macOS
    Quando eu abro o preview de um componente
    Então o preview renderiza dentro do app desktop

  @todo @g4
  Cenário: Vulkan nativo é o renderizador padrão no Linux desktop
    # ADR 0026 (#664): PAPRIKA_DESKTOP_NATIVE_GPU removido; o Linux desktop
    # expõe renderização Vulkan nativa por padrão. Manual: paprika-desktop no
    # Linux e verificar o chip do renderizador na ZoomBar.
    Dado que o paprika-desktop roda em Linux com Vulkan disponível
    Quando eu abro um documento
    Então o canvas renderiza via Vulkan nativo