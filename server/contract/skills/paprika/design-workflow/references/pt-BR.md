# Paprika: fluxo de design (pt-BR)

Guia resumido em português do Brasil para o modelo de documento e fluxo de trabalho do Paprika.

## Modelo de Documento

- Documento = mapa plano de nós + `rootIds` (páginas ou quadros de topo em coordenadas do canvas).
- Tipos: `frame` (contêiner com estilo e layout), `group` (agrupamento sem pintura), `page` (canvas separado), `rect`, `ellipse`, `text`, `image`, `path`, `shape`, `connector`, `sprite` e `sprite_layer`.
- Prefira quadros com `layout` (`row`, `column`, `grid`), `width`/`height` em px, `"hug"` ou `"fill"`, em vez de posicionamento absoluto manual.

## Escada de Leitura

1. `get_document_outline` para visão geral, tokens e limites de página.
2. `find_nodes` com filtro estreito (`type`, `name`, `text`, `within`).
3. `get_nodes` apenas para os IDs necessários.
4. `get_bounds` (com `painted: true` quando precisar da caixa de tinta real).

## Ciclo de Criação e Revisão

1. Consulte tokens, fontes e regras existentes com `get_design_system`.
2. Crie quadros inteiros com filhos em uma única chamada (`create_nodes` ou `apply_ops`) e agrupe múltiplas chamadas com `batch`.
3. Rode `lint_design` e corrija erros/avisos de contraste, recorte, overflow e glifos ausentes.
4. Valide visualmente com `render_screenshot` (use `region` e `grid` para inspeção detalhada).
