# language: pt
Funcionalidade: Sprites e animação — modo de pixels, ferramentas, cels e timeline
  Como responsável por qualidade
  Quero cobrir as 7 regras da área Sprites/Animação do inventário (qa/REGRAS-EXTRAIDAS.json)
  Para que regressões do editor de pixels sejam detectadas antes da release

  # Evidência de código: server/contract/mcp.json (create_sprite, paint_pixels,
  # get_pixels, set_palette, step_history); server/internal/server/mcp_sprite.go
  # (create_sprite retorna spriteId/layerIds; legendAlphabet em sprite_pixels.go
  # fixa o símbolo de cada índice de paleta em camadas indexed); apps/web/src/
  # components/frontends/pixel-editor/* (pixel-bar, pixel-palette, pixel-timeline);
  # apps/web/src/editor/use-pixel-edit.ts (enter/exit/step) e shortcuts.ts
  # (pixelHotkeys B/E/G/I/L/U; ","/"." trocam frame; Shift+A abre a timeline).
  # Comportamento comprovado pelos specs packages/e2e/test/e2e/sprite-edit.e2e.test.ts
  # e sprite-canvas.e2e.test.ts. As ferramentas I (conta-gotas), L (linha) e U
  # (retângulo) com modificadores Shift têm cobertura em pixel-editor.test.tsx
  # (testes de componente) e ficam fora destes cenários.

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial
    E que existe o sprite "Herói" com grade 4×4, 2 frames e camada "Base"

  @sprites @smoke
  Cenário: Duplo clique entra no modo de pixels e Esc sai
    Quando o agente dá duplo clique no sprite "Herói"
    Então o modo de edição de pixels está visível
    E a paleta de cores está visível
    Quando o agente pressiona a tecla "Escape"
    Então o modo de edição de pixels desaparece

  @sprites
  Cenário: O botão Concluir também sai do modo de pixels
    Quando o agente dá duplo clique no sprite "Herói"
    E o agente clica em "Concluir"
    Então o modo de edição de pixels desaparece

  @sprites
  Cenário: Pincel pinta, borracha apaga e cada Ctrl+Z desfaz uma operação
    Quando o agente dá duplo clique no sprite "Herói"
    E o agente pinta o traço da célula (0, 1) até a célula (3, 1)
    Então o frame 0 do sprite "Herói" tem a linha 1 "1111"
    Quando o agente pressiona a tecla "e" e clica na célula (1, 1)
    Então o frame 0 do sprite "Herói" tem a linha 1 "1.11"
    Quando o agente pressiona a tecla "Control+z"
    Então o frame 0 do sprite "Herói" tem a linha 1 "1111"
    Quando o agente pressiona a tecla "Control+z"
    Então o frame 0 do sprite "Herói" tem a linha 1 "...."

  @sprites
  Cenário: Balde preenche a região clicada com a cor primária
    Quando o agente dá duplo clique no sprite "Herói"
    E o agente clica na cor "Cor 2" da paleta
    E o agente pinta o traço da célula (0, 1) até a célula (3, 1)
    Então o frame 0 do sprite "Herói" tem a linha 1 "2222"
    Quando o agente clica na cor "Cor 1" da paleta
    E o agente pressiona a tecla "g" e clica na célula (0, 1)
    Então o frame 0 do sprite "Herói" tem a linha 1 "1111"

  @sprites
  Cenário: Pintar em um cel vinculado pergunta antes de separar
    Dado que o frame 0 tem o pixel vermelho em (0, 0)
    E que o frame 1 repete o frame 0
    Quando o agente dá duplo clique no sprite "Herói"
    E o agente pressiona a tecla "."
    E o agente clica na célula (1, 1)
    Então o diálogo "Este cel repete o frame 1" aparece
    Quando o agente clica em "Separar e pintar"
    Então o frame 1 do sprite "Herói" tem a linha 0 "1..."
    E o frame 1 do sprite "Herói" tem a linha 1 ".1.."
    E o frame 0 do sprite "Herói" tem a linha 1 "...."
    E o vínculo do cel do frame 1 foi removido

  @sprites @mcp
  Cenário: Editar a paleta repinta todos os frames numa única operação
    Dado que o frame 0 tem o pixel vermelho em (0, 0)
    E que o frame 1 tem o pixel vermelho em (3, 3)
    Então o frame 0 do sprite "Herói" tem a linha 0 "1..."
    E o frame 1 do sprite "Herói" tem a linha 3 "...1"
    Quando o agente chama set_palette mudando o índice 1 para "#00ff00"
    Então a paleta do sprite "Herói" tem a cor "#00ff00" no índice 1
    E o frame 0 do sprite "Herói" tem a linha 0 "1..."
    E o frame 1 do sprite "Herói" tem a linha 3 "...1"
    Quando o agente chama step_history com direction "undo"
    Então a paleta do sprite "Herói" tem a cor "#ff0000" no índice 1
    E o frame 0 do sprite "Herói" tem a linha 0 "1..."

  @sprites
  Cenário: A linha do tempo mostra cels, marca o vinculado e trava/oculta camadas
    Dado que o frame 0 tem o pixel vermelho em (0, 0)
    E que o frame 1 repete o frame 0
    Quando o agente dá duplo clique no sprite "Herói"
    Então a linha do tempo do sprite está visível
    E a linha do tempo mostra o cel "Base, frame 1"
    E a linha do tempo mostra o cel "Base, frame 2, repete o frame 1"
    Quando o agente clica em "Travar Base"
    Então a camada "Base" está travada no documento
    Quando o agente clica em "Ocultar Base"
    Então a camada "Base" está oculta no documento

  @sprites
  Cenário: Shift+A abre a timeline de animação sem alterar o documento
    Dado que a contagem de nós do documento foi registrada
    Quando o agente pressiona a tecla "Shift+a"
    Então a timeline de animação está visível
    E a contagem de nós do documento não mudou
    Quando o agente pressiona a tecla "Escape"
    Então a timeline de animação desaparece