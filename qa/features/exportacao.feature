# language: pt
Funcionalidade: Exportação de código — export_code, import_html e bezels
  Como responsável por qualidade
  Quero cobrir as 3 regras da área Exportação do inventário (qa/REGRAS-EXTRAIDAS.json)
  Para que os exports de código e o import com computed não regredissem em silêncio

  # Evidência: server/contract/mcp.json (export_code, import_html); handlers em
  # server/internal/server/mcp.go — export_code devolve o código como bloco de
  # texto (textResult); import_html com computed=true acrescenta o aviso
  # "styles were resolved from <style> rules and written inline" e devolve
  # {created, version, warnings} em structuredContent (importWrite;
  # htmlcomputed_test.go cobre var()/rem/estado :hover no parser Go).
  # Marcadores de saída verificados em server/internal/core/render.go:
  # html → "<!doctype html>" (l.608); react → "export function <Componente>()"
  # (ExportReactOpts, l.855); svg → "<svg" (svgExport.go); fonts link →
  # <link rel="stylesheet" href="https://fonts.googleapis.com/css2?…">
  # (exportfonts.go l.230/395). A fixture usa "Inter, system-ui, sans-serif".
  #
  # Regra 1 (8 presets + upload Custom + bezel só overlay): o catálogo de
  # presets é o enum DeviceFrameKind em packages/core/src/schema.ts (ios-phone,
  # android-phone, ios-tablet, android-tablet, notebook, desktop-mac,
  # desktop-pc, custom); o upload PNG/SVG/WebP da categoria Custom é UI do app
  # desktop (custom-bezel-dialog.tsx), fora do escopo BDD web. Cobre-se aqui a
  # parte de produto verificável: o bezel é overlay do canvas e não vaza para
  # os exports de código.

  Contexto:
    Dado que o servidor Paprika está rodando com a fixture "demo"

  @exportacao
  Cenário: export_code gera HTML standalone, React e SVG do frame "login"
    Quando o agente exporta o código do frame "login" no formato "html"
    Então o export contém "<!doctype html>"
    E o export contém "Bem-vindo de volta"
    Quando o agente exporta o código do frame "login" no formato "react"
    Então o export contém "export function"
    Quando o agente exporta o código do frame "login" no formato "svg"
    Então o export contém "<svg"

  @exportacao
  Cenário: a opção de fontes controla o link do Google Fonts no export
    Quando o agente exporta o código do frame "login" no formato "html" com fontes "link"
    Então o export contém "fonts.googleapis.com"
    Quando o agente exporta o código do frame "login" no formato "html" com fontes "none"
    Então o export não contém "fonts.googleapis.com"

  @exportacao
  Cenário: import_html com computed resolve styles de <style> sem Chromium
    # O contêiner usa display:flex de propósito: sem ele, o importador achata
    # descendentes inline textuais num único text run com o estilo do contêiner
    # (htmlimport.go l.744 + mapa htmlInline — comportamento intencional do
    # modelo de texto do canvas; o teste do produto TestComputedHTMLParserCascade
    # em htmlcomputed_test.go também ancora no flex). Dentro de flex, cada
    # elemento inline vira seu próprio nó com estilo calculado.
    Quando o agente importa o HTML a seguir com o resolvedor de estilos:
      """
      <style>
        :root { --brand: #00aa44; font-size: 16px; }
        .card { display: flex; width: 120px; padding: 4px; color: #112233; }
        .card > span { color: var(--brand); font-size: 1.25rem; }
        .card > span:hover { color: #ff0000; }
      </style>
      <div class="card"><span>Oferta</span></div>
      """
    Então o relatório informa que os estilos foram resolvidos das regras <style>
    E o frame importado tem largura 120
    E o texto "Oferta" tem a cor "#00aa44" e o tamanho 20

  @exportacao
  Cenário: o bezel do device frame é overlay do canvas e fica fora do export
    Dado que o frame "login" tem o device frame "custom" com o asset "bezel-teste"
    Quando o agente exporta o código do frame "login" no formato "html"
    Então o export não contém "bezel-teste"
    E o export contém "Bem-vindo de volta"