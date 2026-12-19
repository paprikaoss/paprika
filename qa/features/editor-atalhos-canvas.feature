# language: pt
@smoke
Funcionalidade: Atalhos de teclado do canvas
  Como designer usando o canvas do Paprika
  Quero que os atalhos funcionem de forma previsível e não interfiram na digitação
  Para editar sem sair do teclado

  # Comportamento validado contra apps/web/src/editor/shortcuts.ts e
  # apps/web/src/adapters/canvas-keys.ts: teclas de ferramenta (V/R/T) com escopo
  # "letters" que cede a campos de texto, nudge 1px / Shift+nudge 10px,
  # Esc=selecionar pai, Enter=selecionar filhos, PageUp/Down=reordenar Z,
  # toggle "Atalhos de uma tecla" no header (persistido em localStorage).
  # Labels da UI em pt-BR (apps/web/src/i18n/locales/app.ts).

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"
    E que o canvas está aberto na página inicial

  Cenário: Teclas únicas selecionam a ferramenta
    Quando eu pressiono "V"
    Então a ferramenta "Selecionar" está ativa
    Quando eu pressiono "R"
    Então a ferramenta "Retângulo" está ativa

  Cenário: Atalhos não disparam dentro de campos de texto
    # Adaptado ao fluxo comprovado: duplo clique na camada abre o campo de renome
    # "Nome da camada" (panels.e2e.test.ts). A regra coberta é a mesma — teclas
    # únicas cedem a input/textarea/contenteditable (escopo TEXT_ENTRY).
    Dado que o nó "plano" está selecionado
    E que o campo de renome da camada está focado
    Quando eu digito "r" no campo focado
    Então a ferramenta "Retângulo" NÃO está ativa
    E o caractere "r" foi digitado no campo

  Cenário: Toggle "Atalhos de uma tecla" desativa os atalhos e persiste
    Quando eu desligo o toggle no header
    E recarrego a página
    Então os atalhos de tecla única continuam desativados

  Cenário: Setas movem a seleção e Shift move 10px
    Dado que o nó "plano" está selecionado
    Quando eu pressiono a seta direita uma vez
    Então o nó se move 1px para a direita
    Quando eu pressiono Shift+seta direita
    Então o nó se moveu mais 10px para a direita
    E um único Ctrl+Z desfaz apenas o último movimento

  Cenário: Esc seleciona o pai e Enter seleciona os filhos
    Dado que o frame "login" tem filhos no canvas
    E que o filho "Título" está selecionado
    Quando eu pressiono "Esc"
    Então o frame "login" está selecionado
    Quando eu pressiono "Enter"
    Então o filho "Título" está selecionado

  Cenário: Page Up e Page Down reordenam Z um passo por vez
    Dado que o frame "login" tem três ou mais filhos empilhados
    E que o filho "Campo Senha" está selecionado
    Quando eu pressiono "Page Down"
    Então "Campo Senha" desce um passo na ordem Z
    E a operação conta como um único passo de undo