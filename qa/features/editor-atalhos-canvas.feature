# language: pt
@todo
Funcionalidade: Atalhos de teclado do canvas
  Como designer usando o canvas do Paprika
  Quero que os atalhos funcionem de forma previsível e não interfiram na digitação
  Para editar sem sair do teclado

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial

  Cenário: Teclas únicas selecionam a ferramenta
    Quando eu pressiono "V"
    Então a ferramenta de seleção está ativa
    Quando eu pressiono "R"
    Então a ferramenta de retângulo está ativa

  Cenário: Atalhos não disparam dentro de campos de texto
    Dado que estou editando texto inline em um nó
    Quando eu digito "V" no conteúdo do texto
    Então a ferramenta de seleção NÃO é ativada
    E o caractere "V" é inserido no texto

  Cenário: Toggle "Single-key shortcuts" desativa os atalhos e persiste
    Dado que o toggle "Single-key shortcuts" está ligado por padrão
    Quando eu desligo o toggle no header
    E recarrego a página
    Então os atalhos de tecla única continuam desativados

  Cenário: Setas movem a seleção e Shift move 10px
    Dado que há um nó retângulo selecionado
    Quando eu pressiono a seta direita uma vez
    Então o nó se move 1px para a direita
    Quando eu pressiono Shift+seta direita
    Então o nó se move mais 10px para a direita
    E cada movimento é um passo de undo separado

  Cenário: Esc seleciona o pai e Enter seleciona os filhos
    Dado que há um frame com um retângulo dentro
    E que o retângulo está selecionado
    Quando eu pressiono Esc
    Então o frame pai é selecionado
    Quando eu pressiono Enter
    Então o retângulo filho é selecionado

  Cenário: Page Up e Page Down reordenam Z um passo por vez
    Dado que há três nós empilhados na página
    E que o nó do topo "A" está selecionado
    Quando eu pressiono Page Down
    Então "A" desce um passo na ordem Z
    E a operação conta como um único passo de undo
