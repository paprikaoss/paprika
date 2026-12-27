[🇺🇸 English](../en-US/agent-feedback.md) | 🇧🇷 Português

# Registro de feedback de agentes

Atritos encontrados por agentes de IA usando o Paprika via MCP, anotados durante trabalho real.
Formato: data · tarefa · o que o agente precisava vs. o que aconteceu · proposta · prioridade.

## 2026-11-21: desenhar 5 propostas de ícone + tema (`scripts/brand/draw-brand.mjs`)

Tarefa: um agente desenhou 5 ícones flat de páprica com complexidade crescente (de 3 a ~20 formas), cada um em 240/96/48/24 px, ao lado de uma paleta e de uma amostra de UI, usando só ferramentas MCP.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 1 | Formas orgânicas (silhueta de pimentão) | Só existem `rect`/`ellipse`; o pimentão foi montado com elipses sobrepostas e rotacionadas | Feito (`path` com curvas bezier em 2026-11-21; MCP `combine_paths` / ops booleanas no core em PAP-A-003; UI **Combinar** no canvas em PAP-A-094, `v2.0.0`) | — |
| 2 | Pôr o cabo na ponta de uma vagem rotacionada | A rotação gira em torno do centro da caixa e o agente teve de fazer trigonometria; o cálice ficou fora do lugar duas vezes e só o screenshot mostrou | Feito (2026-11-22, PAP-A-001): `get_bounds` devolve origin + cantos; `path_info` ganha origin / transformOrigin | — |
| 3 | O mesmo ícone em 4 tamanhos | Sem componentes/instâncias nem escala: o script regerou todas as formas com um fator (4× os nós, edição não propaga) | Feito (2026-11-22, PAP-B-017): componentes + instâncias com `scale` e `duplicate_nodes` com `scale` | — |
| 4 | 5 temas lado a lado | Tokens são globais; foi preciso prefixar à mão (`p1.brand` … `p5.brand`) e reescrever em cada nó | Feito (2026-11-21, ver #45): modos de tema (`set_tokens` com `mode`) e `mode` num frame ou página; coleções nomeadas continuam em aberto | — |
| 5 | Conferir o resultado na máquina do usuário | `render_screenshot` falhou: o Playwright 1.63 exige o Chromium 1243 e só havia o 1228 | Feito (2026-11-22, PAP-B-062): browser ausente ou incompatível é informado na inicialização e quando o screenshot falha, com `pnpm --filter @paprika/e2e exec playwright install chromium` | — |
| 6 | Pegar erro visual sem screenshot | `lint_design` passou com o cálice solto da vagem | Feito (2026-11-22, PAP-B-066): `detached-sibling`, `near-gap` (abaixo de 4px) e `fully-hidden` | — |
| 7 | Ler resultados estruturados | As ferramentas devolvem JSON como texto; o agente precisa parsear string | Feito (2026-11-21, ver #48): `outputSchema` + `structuredContent` em toda ferramenta que responde JSON | — |
| 8 | Wrappers de layout sem recorte | Todo frame wrapper precisou de `clip: false` e `fill: "transparent"` | Feito (2026-11-21): nó `group` | — |
| 9 | Lint menos ruidoso | 21 infos de `raw-color` para literais intencionais (alças brancas, texto preto em botões) | Feito (2026-11-22, PAP-B-066): `lintIgnore` por nó e `minSeverity` no `lint_design` | — |
| 10 | Saber quem fez o quê | O nome do ator vem do User-Agent HTTP (`node`, `brand-agent`), não do cliente MCP | Feito (2026-11-21, ver #48): `agent:<clientInfo.name>`, também no HTTP | — |
| 11 | Um desfazer para "desenhar proposta 3" | 7 entradas no histórico para uma execução do script (nome, tokens, 5 criações) | Feito (2026-11-21, ver #48): `batch` em toda ferramenta de escrita | — |
| 12 | Idioma para agentes | Guia e erros em português; prompts em inglês misturam idiomas | Feito (2026-11-21, ver #48): guia, descrições e erros em inglês; `get_design_guide {language: "pt-BR"}` | — |
| 13 | Vários quadros | Tudo divide um canvas só; as propostas foram empilhadas à mão com `y` fixo | Feito (2026-11-22, PAP-B-061): páginas já existiam; um frame novo de topo sem x/y cai no espaço livre (`place: "free"`) | — |
| 14 | Ver o agente desenhar depois que o servidor trocou de arquivo | A aba aberta reconectou no documento novo mas manteve zoom/pan antigos; os quadros novos podiam ficar fora da tela (corrigido: o canvas reenquadra quando o id do documento muda) | Feito nesta mudança | — |

## 2026-11-21: curvas bezier (nó `path`, caneta, `path_info`)

Tarefa: adicionar curvas bezier para agentes e humanos desenharem formas orgânicas e redesenhar a páprica só com paths (`packages/server/scripts/bezier-demo.mjs`, removido junto com o servidor TypeScript).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 15 | Caixa do nó igual ao desenho | Sem `width`/`height`, a caixa vai da origem do nó até a borda da curva; um `d` que começa em (40,30) deixa espaço vazio no canto e o lint de overflow mede essa caixa | Feito (2026-11-22, PAP-A-001): `normalize: true` no create; `path_info.origin` informa a folga | — |
| 16 | Camadas de vários paths como uma forma (corpo, sombra, brilho, cálice) | Cada parte repete o mesmo `x`/`y`; mover a pimenta é mover 5 nós | Feito (2026-11-21): nó `group` (ver #8) | — |
| 17 | Editar um ponto de controle | Mudar uma curva exige reescrever a string `d` inteira | Feito (2026-11-24, PAP-B-076, https://github.com/paprikaoss/paprika/pull/170): `edit_path` move uma âncora ou as alças; `path_info.anchors` lista os mesmos pontos | — |
| 18 | Saber o tamanho desenhado antes de posicionar uma parte | `path_info` com `canvasBounds` respondeu numa chamada só; também pegou um erro de digitação (`d inválido: número esperado na posição 12`) | Manter: erros de parse com posição em todo campo string | — |

## 2026-11-21: servidor em Go com SQLite (`server/`)

Tarefa: reimplementar o servidor em Go com o mesmo contrato, guardando os dados em SQLite.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 19 | Saber o que o servidor promete aos agentes | A lista de ferramentas e as instruções só existiam como código TypeScript; uma segunda implementação divergiria | Feito: `server/scripts/gen-contract.mjs` extrai `tools/list` e as instruções para `server/contract/mcp.json`, e a suíte de paridade confere que os dois servidores devolvem o mesmo contrato. Com a remoção do servidor TypeScript, o `mcp.json` passou a ser o próprio contrato, editado à mão e conferido pelo `packages/e2e` | — |
| 20 | Desfazer depois de reiniciar | No servidor com arquivo, o histórico ficava em memória e se perdia ao reiniciar | Feito no servidor Go: as duas pilhas são gravadas no SQLite junto com cada mudança | — |
| 21 | Consultar o design sem carregar tudo | O agente precisava chamar `get_document`/`query_nodes` | Feito (2026-12-22, #725): ferramenta MCP `sql_query` só leitura sobre snapshot SQLite `:memory:` efêmero (`nodes`, `pages`, `tokens`) | — |
| 22 | Mesmo nome de autor em todo lugar | Continua vindo do User-Agent HTTP (ver #10); mantido igual no Go por paridade | Feito (2026-12-10, PAP-A-207): agora é um servidor só; o `clientInfo.name` dá nome ao ator no stdio e no HTTP, preso por um teste de paridade | — |

## 2026-11-21: renderizador do canvas em Rust/WASM (ADR 0002)

Tarefa: prototipar o canvas em Rust/WASM (vello no WebGPU, fallback vello_cpu) e comparar com o canvas DOM ([ADR 0002](adr/0002-renderizador-canvas-rust-wasm.md)). Sem chamadas MCP; o atrito é sobre aquilo de que os agentes dependem.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 23 | Carregar um documento de exemplo fora do servidor | `packages/e2e/fixtures/bezier.paprika.json` omite defaults (`visible`, `opacity`…); um renderizador que o leu sem `parseDocument` não desenhou nada em nenhum modo, e só o screenshot mostrou | Gravar os exemplos normalizados, ou dizer no AGENTS.md que todo leitor passa por `parseDocument` | P3 |
| 24 | Conferir um canvas desenhado na GPU pelo navegador headless do agente | O Chromium headless sem GPU perde o device WebGPU ao apresentar um canvas (em JS puro também), então os pixels voltam vazios | Se o canvas for para WebGPU, manter o `render_screenshot` no caminho HTML, ou renderizar offscreen e ler os pixels (como faz `gpu-readback-check.cjs`) | P2 |
| 25 | Escolher o caminho rápido sozinho | O Chromium headless oferece um adapter WebGPU *por software* (SwiftShader), de 45 a 220× mais lento que o vello_cpu; um "WebGPU se existir" ingênuo escolhe ele | Tratar adapters `DeviceType::Cpu` como sem GPU (feito no protótipo) | — |
| 26 | Uma fonte de geometria para agentes e renderizadores | O protótipo recalcula as caixas (e mede um DOM oculto para auto layout) porque o core não expõe geometria resolvida | Feito (2026-11-22, PAP-A-001): `layout(doc)` no core (+ port Go / goldens); MCP `get_bounds` | — |

## 2026-11-21: integração do canvas WASM (`crates/render`, ADR 0002)

Tarefa: ligar o renderizador Rust/WASM ao canvas como híbrido opcional (o WASM desenha as formas, o DOM mantém texto e hit testing). Sem chamadas MCP.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 27 | Conferir o canvas WASM como o agente confere o DOM | O `render_screenshot` renderiza o export HTML, então nunca mostra o que a camada WASM desenha; só um screenshot do canvas ao vivo mostra | Manter screenshots em HTML (determinístico) e confiar no teste de paridade do E2E; se agentes precisarem, uma opção `renderer: "wasm"` no `render_screenshot` que carrega a página do canvas | P3 |
| 28 | Saber qual renderizador o humano está vendo | A escolha fica no navegador (localStorage), então o agente não sabe se o humano vê a saída do DOM ou do WASM | Informar o renderizador e o backend ativos no hello do WebSocket e expor nos metadados do `get_document_outline` | P3 |

## 2026-11-21: landing page desenhada no Paprika (`apps/site`)

Tarefa: desenhar a landing page do projeto no Paprika pelo MCP (desktop e mobile, inglês e português, ≈300 nós) e publicá-la como página web gerada a partir do documento.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 29 | Conferir uma página cuja altura segue o conteúdo | O `render_screenshot` de um frame raiz com `height: "hug"` devolveu uma imagem de 1280×1 px (o `rootBounds` transforma `hug` em 1 px), e o agente teve que conferir a página no próprio navegador | Feito (2026-11-22): o `render_screenshot` mede no navegador uma raiz `hug`/`fill` e dimensiona a imagem por ela | — |
| 30 | Botões e itens de menu com link | Os nós não têm campo de link; o build do site lê uma convenção de nome (`name: "link:<href>"`) e transforma esses nós em `<a>` | Feito (2026-11-23, PAP-B-087): `href` opcional em frames e textos, exportado como `<a>` | — |
| 31 | Uma página para qualquer largura de tela | Os frames raiz têm largura fixa e o `export_code` fixa o body nesse tamanho; a página foi desenhada duas vezes (1280 e 390) e o build estica as raízes até a largura da janela | Feito (2026-11-23, PAP-B-087): `minWidth`/`maxWidth` num frame raiz; o export usa largura 100% entre esses limites | — |
| 32 | Reaproveitar a mesma imagem | O data URI do ícone se repete em 8 nós de imagem (documento com ≈200 KB) | Feito (2026-11-23, PAP-B-087): assets do documento via `set_assets` e `src` `$nome` | — |
| 33 | Marcar uma imagem como decorativa | O `lint_design` avisa `missing-alt` para `alt: ""`, que é o HTML correto para imagem decorativa | Feito (2026-11-23, PAP-B-087): `decorative: true` pula o lint de alt e exporta `alt=""` | — |

## 2026-11-21: seleção múltipla, grupos e páginas (leva 1 do backlog)

Tarefa: adicionar nós `group` e `page` ao core (TS e Go), as ferramentas MCP `group_nodes`, `ungroup_nodes` e `create_page`, e seleção múltipla, laço e páginas no canvas. Atende #8, #13 e #16.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 34 | Agrupar ou desagrupar a partir de um cliente que pode estar atrasado | O canvas expandia `group`/`ungroup` em ops primitivas na própria cópia do documento; quando um agente escrevia no meio, o desagrupar usava a posição antiga do grupo e os filhos pulavam | Feito: `group`, `ungroup` e `add_page` são ops de verdade, expandidas dentro de `applyOps` sobre o documento atual, então clientes e agentes mandam a intenção, não coordenadas | — |
| 35 | Saber o tamanho de um grupo | A caixa do grupo vem dos filhos ao fim de cada transação, então escrever `width`/`height` nele é rejeitado com uma mensagem que explica o motivo | Manter a regra; `describe_node` já mostra a caixa ajustada | — |
| 36 | Pôr conteúdo numa página numa chamada | Com páginas, todo nó de topo precisa ser página; a checagem roda no fim da transação, então `create_page` + `create_nodes` com `parentId` funciona, mas um nó solto no topo falha com uma mensagem que o nomeia | Feito (2026-12-22, #725): opção `pageId` e padrão na primeira página em `create_nodes` para documentos com páginas | — |

## 2026-11-21: componentes e instâncias (leva 1 do backlog, item 2)

Tarefa: componentes (`component: true`) e instâncias (`instanceOf`, `scale`, `overrides`) no core (TS e Go), as ferramentas MCP `create_component`, `create_instance` e `detach_instance`, e painéis no inspector para instâncias e cópias. Atende #3.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 37 | Trocar algo numa cópia sem saber o id gerado | Os ids das cópias são derivados (instância + id de origem), então o agente não os adivinha | Feito: `create_instance` devolve `copies` (id de origem → id da cópia), e `overrides` pode ser escrito na instância pelo id de origem | — |
| 38 | Escalar um conjunto de ícones | O mesmo ícone em 4 tamanhos agora é 1 componente + 4 instâncias com `scale`; um `fontSize` que é token não escala | Feito (2026-12-22, #725): tokens `$token` numéricos de tamanho escalados com suporte a modos em `scaleGeometry` nos cores TS e Go | — |
| 39 | Pôr uma instância de botão dentro de um componente de card | Instâncias dentro de componentes eram recusadas, então design systems aninhados pediam detach ou componentes planos | Feito (2026-11-23, PAP-B-086): instâncias aninhadas, overrides endereçados por caminho (`instância/cópia`), mais props e slots de componente | — |

## 2026-11-21: colar SVG/HTML e exportar SVG (leva 1 do backlog, item 3)

Tarefa: `importSVG`, `importHTML` e `exportSVG` no core (TS e Go), as ferramentas MCP `import_svg` e `import_html`, `export_code` com formato `svg`, `GET /api/svg`, e colar mais um botão de export no canvas.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 40 | Trazer um ícone de um conjunto SVG | Antes o agente traduzia cada `<rect>`/`<circle>`/arco à mão para `d`; agora o `import_svg` faz isso numa chamada e diz o que ficou de fora em `warnings` | Feito (2026-11-24, PAP-B-078): sprites `<use>`/`<symbol>` são expandidos e `<text>` vira nó de texto. Imagens, gradientes, máscaras e `<style>` continuam avisos | — |
| 41 | Exportar SVG de um nó com auto layout sem navegador | O core não coloca sozinho filhos `hug`/`fill`/row/column, então `exportSVG` sem medida falha apontando para `export_code` | Feito (2026-11-22, PAP-A-002): `exportSVG` / `export_code` svg / `GET /api/svg` usam as caixas do `layout(doc)`; o texto quebra em `\n`; gradientes e imagens de fundo ficam de fora | — |
| 42 | Reaproveitar um componente de uma página web | O `import_html` só lê `style=""` inline; o HTML copiado da maioria dos sites depende de classes, então o resultado sai simples | Feito (2026-11-24, PAP-B-078): `import_html` com `computed: true` renderiza no Chromium do servidor e grava os estilos computados do autor. O importador puro continua só com estilo inline. Chromium ausente é erro, sem fallback silencioso | — |

## 2026-11-21: edição de path ponto a ponto (leva 1 do backlog, item 4)

Tarefa: funções no core que transformam `d` em âncoras com alças e de volta (`pathToSubpaths`, `moveAnchor`, `moveHandle`, `insertAnchor`, `removeAnchor`, `toggleSmooth`, `pathEditProps`) e um modo de edição de pontos no canvas.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 43 | Ajustar um ponto de um vetor que o agente desenhou | O humano agora arrasta no canvas; o agente ainda reescreve `d`, e depois de uma edição humana o `d` que ele lê vem com outros números (quadráticas e arcos viram cúbicas, a caixa é renormalizada) | Feito (2026-11-24, PAP-B-076, https://github.com/paprikaoss/paprika/pull/170): `edit_path` usa os helpers do canvas, e `path_info.anchors` lista os mesmos pontos | — |
| 44 | Editar um vetor dentro de um frame com layout automático | A posição do nó vem do layout, então quando a edição move o canto superior esquerdo do desenho a caixa cresce no lugar e a forma se desloca nessa medida | Feito (2026-12-22, #725): paths filhos de auto-layout são promovidos a `layoutPositioning: "absolute"` com coordenadas deslocadas quando a edição de pontos move a origem superior esquerda | — |

## 2026-11-21: modos de tema e tokens como variáveis CSS (leva 1 do backlog, item 5)

Tarefa: `document.modes` e `mode` em frames e páginas no core (TS e Go), `set_tokens` com `mode`, `export_code` com `cssVariables`, uma seção de tema no inspector e a regra de lint `unknown-mode`. Atende o #4.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 45 | Mostrar a mesma tela clara e escura | Antes o agente duplicava o frame e reescrevia todas as cores; agora grava os valores escuros uma vez (`set_tokens` com `mode`) e põe `mode` numa cópia | Uma ferramenta `duplicate_nodes` que aceite overrides (`mode`, aqui) deixaria o lado a lado em uma chamada | P2 |
| 46 | Saber o valor que um nó recebe de fato | O `get_nodes` mostra `$fg`; o valor depende do `mode` mais próximo acima. O outline mostra `mode=` nos frames e os modos com os tokens | Feito (2026-12-22, #725): `get_nodes {resolve: true}` devolve modo, pinturas e tokens resolvidos por nó | — |
| 47 | Usar um token que só um modo define | Ele resolve dentro desse modo e é erro `unknown-token` fora; no export com variáveis CSS vira `var(--x)` sem valor base | Manter o erro; o agente deve definir também um valor base | — |

## 2026-11-21: camada de agentes (leva 1 do backlog, item 6)

Tarefa: `outputSchema` + `structuredContent` nas ferramentas que respondem JSON, `batch` em toda ferramenta de escrita (um passo só de undo), o ator vindo do `clientInfo` (stdio e HTTP stateless), e guia, descrições das ferramentas, erros, avisos e mensagens do lint em inglês, com o guia em pt-BR sob pedido. Atende #7, #10, #11 e #12.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 48 | Ler resultados sem parsear texto | O `structuredContent` segue o `outputSchema` de cada ferramenta; `get_nodes` e `get_history` mantêm o array puro no texto e o embrulham (`{ nodes }`, `{ entries }`) no `structuredContent`, porque o MCP exige um objeto ali | Feito (2026-12-10, PAP-A-204): o texto é o mesmo objeto do `structuredContent`, também no `list_workspace_ops` | — |
| 49 | Um passo de undo para um script longo | O `batch` junta escritas seguidas do mesmo agente; qualquer edição ou undo do humano no meio fecha o batch, e a chamada seguinte abre uma segunda entrada | Feito (2026-12-22, #725): `openBatch` exposto no `get_history` e exibido no `HistoryPanel` | — |
| 50 | Mesmo nome de ator depois de reiniciar o servidor | No HTTP o nome fica num mapa em memória pelo `Mcp-Session-Id`; depois de reiniciar, o cliente continua com o id antigo e o ator volta ao User-Agent até um novo initialize | Feito (2026-12-10, PAP-A-206): id de sessão desconhecido responde 404 (`-32001`) e o proxy stdio reinicializa sozinho | — |
| 51 | Um idioma só na lista de atividade | Os rótulos padrão das ferramentas agora são em inglês (`create 1 node(s)`), enquanto os rótulos e a interface do próprio canvas seguem em pt-BR | Traduzir a interface do canvas ou localizar as duas por configuração | P3 |

## 2026-11-21: página de workspaces

Tarefa: uma página com os workspaces como tela inicial, com `list_workspaces`, `open_workspace` e `create_workspace` nos dois servidores.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 52 | Trabalhar num segundo workspace sem mexer no humano | O workspace ativo é compartilhado de propósito, então `open_workspace` também troca o canvas do humano; o guia pede ao agente que pergunte antes | Feito (2026-11-22, PAP-B-063): `workspaceId` opcional nas ferramentas de documento, leitura e escrita, sem trocar o canvas | — |
| 53 | Saber que outra pessoa trocou o workspace | A chamada seguinte só vê outro documento; nada no resultado diz que o ativo mudou desde a última chamada do agente | Feito (2026-11-22, PAP-B-063): a primeira linha do outline e todo resultado de escrita trazem o id e o nome do workspace | — |
| 54 | Desfazer depois de uma troca (servidor TypeScript) | O histórico fica em memória, então um workspace reaberto começa com a pilha de undo vazia; o servidor Go restaura do SQLite | Feito (2026-11-22, PAP-B-063): um histórico por workspace enquanto o processo estiver no ar, inclusive o undo de um workspace que não é o ativo | — |

## 2026-11-21: diagramas (formas, conectores, `draw_diagram`)

Tarefa: nós `shape` e `connector`, ferramentas no canvas e `draw_diagram` para agentes, com paridade TS/Go. Notas de desenhar fluxogramas via MCP durante a construção.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 55 | Apagar uma forma e a seta dela numa chamada | `delete_nodes` com a forma primeiro e depois o conector falhava: o delete da forma já tinha levado o conector. Corrigido: um conector removido assim antes, na mesma transação, é ignorado (apagar duas vezes continua sendo erro) | — | — |
| 56 | Saber os ids das setas que o `draw_diagram` criou | O padrão é `<from>-to-<to>` (com `-2`, `-3` nas repetições) e eles voltam em `edges`, na ordem da entrada | — | — |
| 57 | Dizer o que uma seta significa ("sim", "não") | Conectores ainda não têm rótulo; o agente põe um texto pequeno ao lado da seta, que não a acompanha | Feito (2026-11-22): `label` nos conectores e nas ligações do `draw_diagram`, desenhado no meio da rota na cor do traço, com um halo da cor do fundo | — |
| 58 | Mover uma forma de um diagrama sem cruzar outras | A rota em cotovelo ignora obstáculos, então uma forma movida pode fazer uma seta cruzar outra forma | Feito (2026-11-24, PAP-B-077): rotas em cotovelo e arredondadas deixam 8px de folga em volta de outras formas no mesmo pai; `draw_diagram` com `relayout: true` atualiza ids de formas que já existem e recalcula esses conectores num passo de desfazer. PR: https://github.com/paprikaoss/paprika/pull/174. | — |

## 2026-11-21: renomear e excluir workspaces

Tarefa: renomear e excluir na página de workspaces (clique duplo no nome, excluir com confirmação) e como `rename_workspace` / `delete_workspace` nos dois servidores.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 59 | Impedir que um agente apague trabalho sozinho | `delete_workspace` tem `destructiveHint` e o guia pede a confirmação do humano, mas nada obriga; o canvas pergunta, o MCP não | Dois passos: a primeira chamada devolve o que seria perdido e um token; a segunda, com o token, exclui | P2 |
| 60 | Desfazer um renomear | Renomear o workspace ativo é uma escrita `rename_document` (com desfazer); renomear outro muda no lugar, sem desfazer | Um registro de atividade por servidor para operações de workspace, ou uma lixeira que guarda os excluídos por um tempo | P3 |
| 61 | Dizer ao humano por que o canvas mudou | Excluir o workspace ativo abre para todos o outro atualizado mais recentemente; o canvas acompanha, sem mensagem | Um aviso curto no canvas ("workspace X excluído por agent:Y") | P3 |

## 2026-11-21: capas de workspace

Tarefa: imagem de capa nos cards da página inicial (enviar, soltar, remover; sem capa = primeira letra) e `set_workspace_cover` para agentes.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 62 | Dar uma capa a um workspace sem sair dele | `set_workspace_cover` com `rootId` tira o screenshot de um frame de qualquer workspace, ativo ou não, então o agente arruma a página inicial depois de desenhar | — | — |
| 63 | Manter a capa em dia com o design | A capa é uma foto: edições depois no frame não a atualizam | Feito (2026-12-22, #725): capas vivas com atualização automática com debounce em `set_workspace_cover {live: true}` | — |
| 64 | Levar a capa num export | As capas ficam no SQLite ao lado do documento, não no `.paprika.json`, então o `paprika export` as deixa de fora | Feito (2026-12-22, #725): campo opcional de topo `"cover"` (data URL) preservado em export e import de `.paprika.json` | — |

## 2026-11-21: telas do time P2P (Iroh + CRDT)

Tarefa: desenhar as telas do time (painel do time com pessoas, agentes remotos e estado de conexão; convite com link e QR; entrar com progresso e erro de convite vencido; chaves do time; os estados de sync da barra superior) numa página nova "Time P2P" do workspace "Paprika", por um script pelo MCP HTTP (cerca de 900 nós em 9 chamadas `create_nodes`).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 65 | Texto que se ajusta ao conteúdo dentro de auto layout | Um `text` criado sem `width`/`height` tem 100×100, então cada rótulo de uma linha/coluna ocupou um quadrado de 100 px e o primeiro rascunho ficou inutilizável; os nós desenhados à mão no mesmo workspace são todos `hug`×`hug`. Custou apagar e redesenhar tudo | Feito (2026-11-22): `text` novo sem `width`/`height` nasce `hug`×`hug` (só com `width`, `height: "hug"`) | — |
| 66 | Usar o id que `create_page` devolveu | `create_page` responde `{page, created}` e `create_nodes` responde `{created}`; o script leu `created[0]` do jeito errado e passou o objeto inteiro como `parentId` | Feito em parte (2026-11-22): o `create_page` mantém `{page, created, version}` (extras primeiro, como no `group_nodes`), e a descrição agora diz que `page` é a página nova e que `created` também lista a "Página 1" na primeira vez | — |
| 67 | Saber o que `delete_nodes` removeu | Responde `{"created": []}` | Feito (2026-11-22): o `delete_nodes` responde `{deleted, version}` com todo id removido (subárvores e conectores presos) | — |
| 68 | Um frame sem layout que abraça o texto | Um `frame` com `height: "hug"` e sem `layout` (modo none) colapsa para 0, então o texto dentro some; as células da tabela ficaram vazias sem aviso | Feito (2026-11-22): o `lint_design` avisa `hug-without-layout` num frame sem layout que tem filhos e um lado `hug` | — |
| 69 | Ver no `lint_design` os problemas que importam | 140 avisos na página, quase todos um por rótulo de 11 px, com os poucos estouros reais no meio | Feito (2026-11-22, PAP-B-066): `groups` (contagem + primeiros `maxIds` ids por regra, em ordem de severidade), `minFontSize`, `minSeverity` | — |
| 70 | Pegar uma linha mais larga que o frame antes do screenshot | Três cards de 400 px mais os espaços estouraram um quadro de 1320 px; só o screenshot mostrou | Feito (2026-11-22, PAP-B-066): `layout-overflow` quando filhos de row/column saem do frame | — |

Mais simples para o próximo agente:

1. Texto com `hug`×`hug` por padrão (#65): a única mudança que teria poupado um redesenho.
2. Um formato de resultado para as tools de criar/apagar (#66, #67).
3. Lint que agrupa e aponta estouro de layout (#68–#70).

- `create_nodes` aninhado montou uma proposta inteira (≈60 nós) numa chamada, de forma atômica.
- O contraste do `lint_design` guiou a escolha de tokens (`brand.dark` para texto branco em botões).
- `get_document_outline` com `depth: 0` bastou para confirmar o resultado gastando pouco.
- O `lint_design` pegou toda cor literal da landing page (`raw-color`), o que gerou o token `on.brand`.
- Um só motor de estilo: os screenshots que o agente conferiu saem do mesmo `nodeStyle` do canvas.

## 2026-11-22: rodada de acessibilidade (proposta de contraste)

Tarefa: desenhar pelo MCP HTTP, numa sessão na nuvem, um quadro antes/depois das correções de contraste (texto branco sobre o acento, cores das etiquetas de agente) e tirar o screenshot para a decisão do usuário.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 71 | Screenshot de um quadro que abraça o conteúdo | `render_screenshot` de um `frame` raiz com `width`/`height: "hug"` devolveu um PNG de 2×2, sem erro nem aviso; o canvas mostrava o quadro inteiro (ele mede no navegador), o screenshot usa o tamanho gravado. O contorno foi medir o quadro no canvas e fixar largura e altura | Feito (2026-11-22): raízes `hug`/`fill` são medidas no Chromium headless antes do screenshot (mesma mudança do #29) | — |
| 72 | Desenhar no Paprika do próprio usuário a partir da nuvem | A regra design-first aponta para `127.0.0.1:4777` na máquina do usuário; a sessão na nuvem não alcança esse endereço, então o quadro ficou num servidor descartável no container e só o PNG chega ao usuário | `paprika export --root <id>` de um frame só mais uma tool `import_nodes`, ou deixar o sync do time levar um workspace compartilhado de "propostas" | P2 |

- Um `create_nodes` aninhado montou o quadro inteiro (≈100 nós) numa chamada; com `width`/`height: "hug"` em todo texto, o problema do texto 100×100 não apareceu desta vez (o #65 continua valendo para o padrão).

## 2026-11-22: segunda leva do backlog (rótulos nas setas, remover membro e trocar chave)

Tarefa: desenhar via MCP as telas de rótulo nas setas e do time antes de implementar (design-first), primeiro num servidor no container da nuvem, depois no Paprika do próprio usuário.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 73 | Pôr um rótulo no meio de uma seta (antes de existir `label`) | Precisei ler o `d` derivado do connector, achar o meio do primeiro subcaminho à mão e pôr um `text` ali; ele fica para trás quando a seta se move | Feito (2026-11-22): `label` no `connector` e nas arestas do `draw_diagram`, desenhado no meio com halo | — |
| 74 | Distinguir o rótulo de histórico do diagrama do rótulo de uma aresta | `draw_diagram` já aceita um `label` no topo (a entrada do histórico); agora as arestas também aceitam `label`, então a mesma palavra quer dizer duas coisas na mesma chamada | Feito (2026-12-10, PAP-A-205): `historyLabel` em toda ferramenta de escrita, `label` como alias deprecado | — |
| 75 | Copiar um quadro para o Paprika do próprio usuário | Igual ao #72: a sessão na nuvem desenhou no próprio servidor; para levar ao Paprika do usuário, exportou o workspace, converteu em `create_nodes` aninhado (tirando `x/y/width/height/d` derivados dos connectors, que o `create_nodes` recusa) e rodou esse script na máquina do usuário via Remote Control. `create_workspace` + `open_workspace` também trocaram o workspace ativo do servidor do usuário, e devolver o anterior pelo id errou uma vez (o ativo mudou no meio) | Uma ferramenta MCP `import_document` (entra um `.paprika.json`, sai um workspace novo, sem trocar o ativo), e o `create_nodes` ignorar os campos derivados do connector em vez de recusar | P1 |

- #69 e #70 voltaram no painel do time: o `lint_design` acusou os rótulos de 11 px do próprio app (22 avisos) e não pegou um botão "Remover" que estourava a linha.
- O #71 foi resolvido pela mesma mudança do #29 (raízes `hug` são medidas no navegador antes do screenshot).

## 2026-11-22: ilustração plana de pimentão (paths bezier)

Tarefa: desenhar um pimentão vermelho plano (três lóbulos, vãos brancos finos e curvos, cabo verde-oliva) numa página nova "Pimentão" do workspace "Paprika", primeiro a partir de uma descrição em texto e depois da imagem do usuário, com nós `path` compartilhando um `viewBox` 400×400, e salvar os PNGs em `design/`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 76 | Recortar vãos finos de uma forma | Sem operações booleanas nem máscaras, os vãos são traços brancos pintados sobre o corpo vermelho; só funciona em fundo claro e o export não tem furos de verdade | `combine_paths` (`subtract`/`union`/…) no MCP/`apply_ops` feito (PAP-A-003); comando no canvas e `mask` em group / `knockout` no traço ainda abertos | P2 |
| 77 | Mudar o estilo de um nó e mantê-lo por cima | Ao transformar dois lóbulos preenchidos em traços de vão, eles ficaram sob o corpo; foi preciso um `move_nodes` separado (sem `index` = fim) para corrigir a ordem | Aceitar `index` (ou `"front"`/`"back"`) nas props do `update_nodes` | P3 |
| 78 | Decalcar uma imagem de referência | A imagem do usuário chegou ao agente só como imagem; não havia jeito fácil de colocá-la sob o desenho, então cada ponto bezier foi estimado no olho e mapeado com uma escala calculada à mão, em três rodadas de screenshot | Feito (2026-11-24, PAP-B-094): `place_reference` põe uma imagem travada a 50% de opacidade no fundo de um frame, e `render_screenshot` com `compare` desenha essa imagem à direita | — |
| 79 | Salvar o screenshot em arquivo | `render_screenshot` só devolve a imagem ao agente; gravar o PNG no repo exigiu copiar o blob em cache do cliente | Feito (2026-11-22, PAP-B-062): `path` opcional no diretório de screenshots, e `url` `/api/screenshot/<id>` | — |

- Um `viewBox` comum em todos os paths deixou a iteração trivial: cada camada usa as mesmas coordenadas 400×400, e redesenhar a silhueta foi um único `update_nodes`.
- `render_screenshot` com `scale: 2` bastou para avaliar a qualidade das curvas.

## 2026-11-22: folha de componentes shadcn na página Interfaces (PAP-B-030, design first)

Tarefa: desenhar, por MCP, a folha com cada primitivo shadcn e seus estados (hover, foco, desabilitado, aberto), em claro e escuro, na página `Interfaces` do workspace Paprika, antes de instalar qualquer dependência; depois implementar os primitivos em `web-legacy`. Cinco frames raiz, ~570 nós, cinco chamadas `create_nodes`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 80 | Screenshot de uma subárvore que mantém o modo de tema | `render_screenshot { rootId: <frame dentro de um frame com mode: "light"> }` pintou a subárvore com os tokens base (escuro): o modo de um ancestral não viaja até a captura de uma subárvore. Dois close-ups que comparei lado a lado não eram comparáveis, e o contorno (capturar o frame raiz inteiro e recortar localmente) custa bytes e tempo | Feito (2026-11-22, PAP-B-062): a subárvore mantém o modo de tema que herda, e `mode` no `render_screenshot` o substitui | — |
| 81 | Saber que um frame de layout aninhado pegou a caixa padrão | Um frame sem `width`/`height` vira 100×100, e os filhos posicionados dentro dele somem do render: a primeira folha saiu com um único botão visível, sem erro e sem aviso, e o `lint_design` ficou calado. O guia documenta `hug`/`fill`, mas não esse padrão | Feito (2026-11-22, PAP-B-066): `hug-was-meant` num frame de layout 100×100 cujos filhos saem da caixa | — |
| 82 | Texto pequeno numa folha de componentes | O `lint_design` devolveu 31 avisos `small-text` pelas legendas de 10 e 11px de uma folha que espelha o app, cuja própria escala tipográfica (ADR 0003) é `text-2xs` 10px e `text-xs` 11px — o mesmo terreno dos #69 e #70 | Feito (2026-11-22, PAP-B-066): `minFontSize` no `lint_design` (e `scaledMock` no frame) | — |
| 83 | Tokens em todos os campos de estilo | `radius: "$radius.md"` foi recusado ("expected number, received string") enquanto `fill` e `color` aceitam `$token`. Todo raio da folha ficou como número literal, então os raios da folha não acompanham uma troca de token como as cores acompanham | Feito (2026-11-22, PAP-B-065): um campo de comprimento aceita um token numérico (`$radius.*`, `$space.*`, `$text.*` ou qualquer outro); um token de cor nesse campo é recusado; mudar o token relayouta todo frame que o usa | — |
| 84 | O mesmo formato de resultado nas ferramentas de leitura | `get_nodes` responde JSON (`{"nodes": […]}`) e `find_nodes` responde linhas de texto (`frame#id "nome" …`); um script que percorre a árvore por nome precisa tratar dois formatos, e foi exatamente aí que a primeira tentativa falhou | Manter o texto (boa leitura no chat) e aceitar `format: "json"`, ou devolver `structuredContent` em toda ferramenta, como o guia já promete para as de JSON | P3 |

- Os modos de tema fizeram exatamente o que esta folha pedia: `set_tokens {mode: "light"}` mais `mode: "light"` no frame deram um único desenho em dois temas, e os valores claros são agora os valores que `web-legacy/src/styles.css` publica em `.ui-light` — board e código decididos uma vez, não duas.
- Depois da correção, o `lint_design` fica com 0 erros nos cinco frames; o único erro de `contrast` que ele pegou (um link em 4,24:1 sobre superfície clara) era um erro real na paleta, e hoje é outro token no código.
- Redesenhar saiu mais barato que remendar: `delete_nodes` nas cinco raízes e um `create_nodes` novo, tudo num `batch`, desfeito por um único `undo`.

## 2026-11-22: painel de time e roster de agentes, antes e depois (PAP-B-034, design first)

Tarefa: desenhar o painel de time e o roster de agentes como estão hoje e como ficam sobre os primitivos, nos dois
escopos de tema, e migrar `web-legacy/src/Team.tsx` e o roster em `web-legacy/src/AgentCursors.tsx`. Cinco frames raiz na
página `Interfaces`, ~560 nós, e depois o app real em modo `--team` capturado para o registro.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 85 | A captura do próprio app dentro do documento de design, como referência do "antes" | Os nós de imagem não se dimensionam como o quadro diz: o mesmo PNG 280×856 pintou certo num quadro 190×581 com `fit: "contain"` num frame e virou uma tira de ~60×12 noutro em que o quadro era do tamanho da fonte; uma fonte 1440×900 num quadro 560×350 não pintou nada. O `lint_design` ficou limpo e nenhum erro voltou — só descobri olhando o `render_screenshot`. As capturas acabaram commitadas ao lado do board, não dentro dele | Documentar o que `width`/`height` fazem num nó `image` (escalam, recortam, ou nada), e fazer uma fonte maior que o quadro escalar ou reportar | P2 |
| 86 | Um board cujos nomes de token são os nomes do código | Os tokens da folha são `ui.card` e `ui.mutedFg` (pontos, abreviações), enquanto `web-legacy/src/styles.css` publica `--color-ui-card` e `--color-ui-muted-foreground`. Nada liga um ao outro, então "comparar board com código" é passo humano, e digitei os mesmos valores nos dois lados | Aceitar um alias ou `source` no token (ex.: `ui.card` → `--color-ui-card`), ou deixar o `set_tokens` ler os nomes de um arquivo CSS | P3 |
| 87 | Um token do documento para o vermelho que o app pinta | `--color-accent-strong: #c8401f` está no CSS, mas os tokens de marca do documento são `$accent` (#e04a2b) e `$accent.dark`. Todo botão primário da folha ficou literal, e o `lint_design` devolve infos `raw-color` neles | Adicionar `$accent.strong` (e o ink) aos tokens de marca do documento, para board e CSS chamarem a mesma cor pelo mesmo nome | P3 |

- Um construtor, dois modos: a mesma função do painel desenhou `antes` e `depois` e depois a folha clara, então as três folhas são a mesma geometria e só mudam os pares de tokens e o tamanho dos controles. Isso deixou a comparação legível.
- `lint_design` nos cinco frames: 0 erros, os mesmos avisos `small-text` da folha do PAP-B-030 (o tipo de 11 e 12px do próprio painel), mais os infos `raw-color` do item 87.
- As alturas dos frames tiveram que ser ajustadas na mão de novo (o item 81 continua valendo): uma coluna `hug` dentro de uma linha `hug` cortava o segundo painel até o frame externo ganhar altura explícita.

## 2026-11-22: alças de redimensionar nos quatro cantos (PAP-B-029, design first)

Tarefa: desenhar antes/depois das alças de seleção e um demo de arraste no NW na página `Interfaces`, depois
adicionar as alças NW/NE/SW/SE em `web-legacy/src/Canvas.tsx`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 88 | Comprimentos com token no create_nodes sem segunda passada | `radius: "$radius.md"` e `fontSize: "$text.2xs"` foram recusados (`expected number`); a medida começou em 10px/`$select` sobre `$canvas` e falhou o contraste até um `update_nodes` | Feito (2026-11-22, PAP-B-065): igual ao #83; `radius` e `fontSize` aceitam `$token` na criação | — |

- Três frames raiz, uma chamada `create_nodes`; `lint_design` 0 depois de corrigir tamanhos da medida/nota; capturas em `docs/en-US/assets/boards/PAP-B-029`.

## 2026-11-22: campos numéricos do inspector (PAP-B-027, design first)

Tarefa: desenhar os estados do campo Opacidade (normal, focado, inválido com mensagem) em claro e escuro na página `Interfaces` do workspace Paprika antes de corrigir `Field`/`setNum`; seis frames raiz com altura fixa, uma chamada `create_nodes`, depois screenshots em `docs/en-US/assets/boards/PAP-B-027/`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 89 | `layout.padding` como `[0, 8]` (dois valores) | `create_nodes` respondeu `layout.padding: Invalid input`; só aceita escalar ou tupla de 4. Precisei trocar todo padding para um número só | Feito (2026-11-22, PAP-B-065): o guia diz que padding é um número ou `[topo, direita, baixo, esquerda]`, não dois valores. Cada valor pode ser um token de comprimento | — |
| 90 | `radius: "$radius.md"` numa folha que já usa fills `$ui.*` | Mesma recusa do #83 (`expected number, received string`); o board voltou a usar literais `6` / `8` | Feito (2026-11-22, PAP-B-065): igual ao #83 | — |
| 91 | Saber quais ids em `created` são as raízes | `create_nodes` devolve uma lista plana em DFS de todos os ids aninhados; as seis raízes do board não eram as seis primeiras, e a primeira passagem de screenshot pegou títulos e rótulos | Feito (2026-11-22, PAP-B-064): `create_nodes`, `duplicate_nodes` e as importações devolvem `{ids, roots, created}` (`roots` nomeia cada nó de topo e a caixa; `created` é `{id, name, type, parentId}`; `ids` guarda a lista antiga) e uma linha legível por raiz | — |

- Alturas fixas nas seis raízes evitaram o hang/pitfall de hug do ticket; `render_screenshot` com `scale: 2` bastou para julgar anel de foco e mensagem inválida.
- `find_nodes {name: "PAP-B-027 field", type: "frame"}` foi o jeito confiável de mapear nome do board → id depois da lista plana `created`.

## 2026-11-22: botão de perigo e diálogo de confirmação (PAP-B-026, design first)

Tarefa: desenhar o botão de perigo (estados, claro e escuro) e os diálogos de confirmação (excluir workspace com o nome digitado, vazio e preenchido; remover membro) na página `Interfaces`, depois criar o diálogo e os tokens de perigo em `web-legacy`. Oito frames raiz de altura fixa, ~190 nós, uma chamada `create_nodes`. O workspace ativo no servidor do mantenedor não era o `Paprika`, então o board foi desenhado num `paprika serve` descartável (renomeado `Paprika`) e os PNGs foram para o PR.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 92 | Desenhar num workspace que não é o ativo | O ticket manda desenhar no `Paprika` sem chamar `open_workspace`, mas toda ferramenta age no workspace ativo; sobrou pedir ao humano para trocar ou subir um segundo servidor | Feito (2026-11-22, PAP-B-063): `workspaceId` opcional nas ferramentas de documento (leitura e escrita), para o agente desenhar num workspace nomeado sem mexer no canvas do humano | — |
| 93 | Um `fontFamily` que o renderizador não tem | `fontFamily: "Inter"` saiu em serifa no `render_screenshot` (o app cai na sans do sistema na pilha do CSS), então a primeira folha não parecia o app até a família virar `sans-serif` | Cair na sans-serif genérica quando a família não existe, ou aceitar uma pilha (`"Inter, sans-serif"`) em `fontFamily` | P3 |
| 94 | Um frame `mode: "dark"` num documento cujos tokens base já são os escuros | O `lint_design` respondeu `unknown-mode` para `dark` até os mesmos tokens serem gravados também com `set_tokens {mode: "dark"}`, duplicando os valores da base | Tratar um modo sem tokens como a base, sem aviso, quando o documento só define um outro modo, ou deixar o `set_tokens` apelidar um modo para a base | P3 |

- `lint_design` nos oito frames: 0 erros; os avisos `small-text` são o tipo de 11 px do próprio app (item 82).
- Um anel de foco desenhado como frame de embrulho com `layout` sem `mode` colapsou num ponto (`hug-without-layout`); o lint apontou, e `layout: {mode: "row", padding: 2}` resolveu.
- O contraste foi calculado antes de desenhar, então o vermelho acertou de primeira: branco sobre `#cc2f50` dá 5,13:1 e a tinta `#ff9fb2` dá 7,01:1 sobre `#272d45`.
## 2026-11-22: apagamento em dois passos e o log de operações (PAP-B-015, servidor)

Tarefa: `delete_workspace` em duas chamadas (resumo + token de curta duração) e um log legível das operações
de workspace. Sem folha de design: a mudança é no servidor; a metade de UI (o aviso no canvas) é o PAP-B-026.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 95 | Um lugar só para o guia do agente | O guia vive em dois lugares — `instructions` em `server/contract/mcp.json` (en) e `server/contract/guide.pt-BR.md` — e uma frase sobre uma ferramenta tem que ser editada nas duas à mão. Nada confere se elas batem, então uma ferramenta pode estar descrita num idioma e não no outro | Um teste conferindo que todo nome de ferramenta do contrato aparece nos dois guias (do jeito que `TestToolsMatchContract` amarra os nomes aos handlers) pegaria isso; a frase do `delete_workspace` foi editada duas vezes de propósito | P2 |
| 96 | Contrato e handler andarem juntos | Criar `list_workspace_ops` primeiro só falhou em `TestToolsMatchContract`, que é o mecanismo certo; mas a lista de nomes em `packages/e2e/test/api.test.ts` é uma terceira cópia, que falha separada e com um diff que não diz qual lado se moveu | Manter as duas checagens e, na falha do api, imprimir se quem mudou foi o servidor, o contrato ou a lista do teste | P3 |

- O `mu` do store não é reentrante, e `DeleteWorkspace` já chama `OpenWorkspace`: a entrada `open` do sucessor é logada antes da entrada `delete`, então ler o log do mais recente para o mais antigo dá o apagamento primeiro e a troca logo abaixo. Útil para quem escrever o aviso que ainda falta.
- O documento de design em `127.0.0.1:4777` sumiu quando aquele endpoint passou à pilha do compose com volume novo: a página `Interfaces`, com as folhas do PAP-B-030 e do PAP-B-034, não existe mais, e só os PNGs commitados em `docs/en-US/assets/boards/` sobraram. A folha do PAP-B-026 foi redesenhada num servidor local. O que quer que entre da proposta de guardar as folhas no repositório, um reset de servidor não deveria custar um redesenho.
## 2026-11-22: linguagem de perigo e o padrão de confirmação (PAP-B-026, design first)

Tarefa: desenhar o botão de perigo (antes e depois, nos dois escopos de tema) e o padrão de confirmação antes
de mexer em qualquer código, e aplicar depois em `web-legacy`. Cinco frames raiz, ~330 nós, mais o overview real
capturado antes e depois.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 97 | As folhas de design sobreviverem a uma troca de servidor | `127.0.0.1:4777` saiu do servidor rodando no host e passou à pilha do compose com um volume novo: o documento `Paprika`, que guarda a página `Interfaces` — a folha do PAP-B-030, a do PAP-B-034 e os frames do PAP-B-026 que eu tinha desenhado minutos antes — sumiu do `list_workspaces`. Só os PNGs commitados em `docs/en-US/assets/boards/` sobraram, e a folha teve que ser desenhada de novo pelo script num `paprika serve` que subi eu mesmo | Exportar o documento das folhas para dentro do repositório (`design/boards.paprika.json`, como `design/landing.paprika.json` guarda a landing page) e atualizar a exportação conforme as folhas entram; um reset de servidor custaria um reload, não um redesenho | P1 |
| 98 | Um teste de contraste que não minta | A primeira medição do hover devolveu a cor de repouso porque o `transition-colors` ainda não tinha aterrissado, então a asserção passou sem nunca testar o hover; uma sonda manual com espera de 300 ms mostrou que a lavanda do hover é mais forte e que o texto claro tinha caído para 4,39:1 | Nada para a ferramenta mudar. Registrado porque é fácil repetir: espere a transição, leia depois, e assera os dois estados — como a suíte faz agora | P3 |

- O `lint_design` apontou o texto destrutivo claro em 4,05:1 já na primeira folha, antes de qualquer linha de código — o mesmo tipo de erro que pegou na folha do PAP-B-030, e os alfas dos tokens são os que são hoje por causa dele.

## 2026-11-22: duplo clique na seta para editar o rótulo (PAP-B-028, design first)

Tarefa: desenhar o rótulo da seta em três estados (sem rótulo, editando com cursor e halo, com rótulo), claro e
escuro, antes do editor no lugar no canvas. Seis frames raiz, ~40 nós.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 99 | Estado de campo de texto com contorno de foco tracejado | O editor desenha um contorno `select` tracejado, mas `stroke` em rect e frame só tem `color` e `width`, então a folha mostra o contorno contínuo; o cursor é um rect de 1,5 px sobre um nó de texto | Um campo `dash` em `stroke` de rect, ellipse e frame (conectores já têm `dashed`) deixaria a folha igual ao que o `nodeStyle` pinta | P3 |
| 100 | Exportar o documento das folhas de um servidor em container | `paprika export --db <db>` precisa do arquivo do banco, que fica no volume do compose; o documento só é alcançável por `GET /api/export` | Citar `curl http://127.0.0.1:4777/api/export` em `docs/en-US/design-boards.md` ao lado da forma pela CLI | P3 |
## 2026-11-22: renomear a única página (PAP-B-020, design first)

Tarefa: desenhar o painel de páginas antes, durante e depois de renomear o placeholder "Página 1" de um workspace
sem páginas, e ligar o renomear em `web-legacy`. Seis frames raiz (três estados, claro e escuro), ~60 nós.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 99 | Uma página para desenhar num documento vazio | O workspace ativo não tinha nós, então a página `Interfaces` não existia e `create_page` teve de ser a primeira chamada; o documento de boards do repositório (`docs/en-US/design/boards.paprika.json`) guarda outra página, então não havia o que importar sem que o `--replace` apagasse as folhas que outros tickets desenham em paralelo | Feito (2026-11-22, PAP-B-064): `create_page` com `ensure: true` devolve a página que já tem esse nome, em vez de criar uma segunda | — |
| 100 | Screenshot como arquivo | `render_screenshot` devolve o PNG só em base64 dentro do resultado JSON-RPC, então salvar em `docs/en-US/assets/boards/` exige um script de decodificação a cada ticket | Feito (2026-11-22, PAP-B-062): `path` opcional dentro do diretório de screenshots grava o arquivo e devolve o local | — |

- O `lint_design` apontou a legenda de 11 px (`small-text`) nos seis frames; 12 px resolveu, então as legendas ficam no menor tamanho legível do app.
- O modo `light` no frame, mais os mesmos tokens `pg.*` sobrescritos em `set_tokens {mode: "light"}`, renderizou os dois temas a partir de um só conjunto de nós, sem editar cor por frame.

## 2026-11-22: aviso no canvas quando um agente apaga ou troca o workspace (PAP-B-037, design first)

Tarefa: desenhar o aviso sem bloquear (apagar com contagens, abrir, renomear; claro e escuro) antes de
ligar o `WorkspaceNotice` e o broadcast WebSocket `workspaceOp`. Seis frames raiz.

| # | Needed | What happened | Proposal | Pri. |
|---|--------|---------------|----------|------|
| 101 | Ouvir operações de workspace no canvas sem pollear HTTP | `list_workspace_ops` existe, mas o canvas ao vivo só via patches do documento; apagar o workspace ativo deixava o humano num editor morto até dar refresh | Broadcast de cada entrada nova do log como `{type:workspaceOp, op}` no hub WebSocket (ler o log; pular entradas anteriores ao subscriber) | P2 |

- Roots com altura fixa; PNGs em `docs/en-US/assets/boards/PAP-B-037/`.
- Aviso com `role=status` e sem roubar foco; na visão geral o mount cobre o delete depois que a rota do canvas some.

## 2026-11-22: painéis laterais recolhem num botão flutuante (PAP-B-024, design first)

Tarefa: desenhar os painéis recolhidos (só o da esquerda, os dois) ao lado do layout expandido, claro e escuro,
e conferir que os botões flutuantes não cobrem a toolbar nem a lista de agentes, antes de escrever a UI. Seis
frames raiz em `Interfaces`, desenhados por um script numa única chamada de `create_nodes`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 101 | Capturas de tela como arquivo | `render_screenshot` só devolve base64 dentro do JSON do resultado, então cada PNG teve que ser decodificado à mão num script antes de entrar em `docs/en-US/assets/boards/` | Feito (2026-11-22, PAP-B-062): `path` opcional grava o PNG no diretório de screenshots e devolve o local | — |
| 102 | Um mock em escala menor vira texto minúsculo no lint | As folhas são o layout real a dois terços do tamanho, então todo rótulo tem 8–9px e o `lint_design` devolve um aviso `small-text` por rótulo, o que enterra os achados que importam | Feito (2026-11-22, PAP-B-066): `scaledMock` no frame, ou `minFontSize` no `lint_design` | — |
| 103 | Espaço livre para um frame novo | Nada diz onde o próximo frame de topo cabe sem pisar no de um ticket paralelo: o outline teve que ser varrido atrás de coordenadas e as folhas foram para `x=2000` na mão | Feito (2026-11-22, PAP-B-061): `get_document_outline` e `get_bounds` (sem ids) devolvem a caixa do conteúdo e o próximo lugar livre; `create_nodes` usa `place: "free"` quando x e y faltam | — |
| 104 | Ícones pelo nome | Os botões flutuantes usam `PanelLeftOpen` e `PanelRightOpen` do lucide, e a folha teve que carregar o path deles digitado à mão, que é como um ícone da folha pode divergir do app | O `import_svg` já existe; um jeito de importar um ícone do lucide pelo nome fecharia o ciclo | P3 |

- O botão do painel direito recolhido cai onde está a lista de agentes (canto superior direito do canvas); a folha mostrou isso antes de qualquer código, e a lista desce para baixo do botão só enquanto aquele painel está recolhido.

## 2026-11-22: visão geral e diálogos no shadcn (PAP-B-031, design first)

Tarefa: desenhar a visão geral de workspaces (grade, formulário de novo workspace, confirmação de exclusão) nos
dois escopos de tema em `127.0.0.1:4777`, depois migrar `Overview.tsx` para `Card`, `Button` e `Input` e
adicionar `card.tsx`. Seis frames em `docs/en-US/assets/boards/PAP-B-031/`; o export de boards em
`docs/en-US/design/boards.paprika.json` já trazia as folhas PAP-B-031 de um desenho anterior (`/tmp/b031/draw.mjs`).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 105 | Reaproveitar um desenho sem redesenhar | Os PNGs e os nós em `boards.paprika.json` já vinham de uma sessão anterior; o ticket só copiou os shots e aplicou o markup | Nada novo — o padrão de board no repositório (item 97) funcionou aqui | — |

- O `ConfirmDialog` já estava em `AlertDialog` com `variant: "destructive"` na ação de confirmar (PAP-B-026); a visão geral só consome.
- Os cards de workspace mantêm `outline` em vez de `border` para a capa não comer a borda ativa; o `Card` vem com `border-ui-border`, mas a visão geral sobrescreve com `border-0` e as classes de outline que já existiam.

## 2026-11-22: shell, toolbar, camadas e páginas no shadcn (PAP-B-033, design first)

Tarefa: desenhar o shell do editor (expandido, esquerdo recolhido, ambos recolhidos) nos dois escopos de
tema em `127.0.0.1:4777`, depois migrar `App` / toolbar / `Layers` / `Pages` / `InlineName` / `PanelResizer`
para os primitivos. Seis frames em `docs/en-US/assets/boards/PAP-B-033/`; o export em
`docs/en-US/design/boards.paprika.json` os carrega.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 108 | ToggleGroup que mantém `role=button` + `aria-pressed` | O Radix `type="single"` vira radiogroup (`role=radio`, `aria-checked`, `aria-pressed` limpo). O E2E da toolbar (`getByRole("button")` + `aria-pressed` + classe `is-active`) quebraria | Usar `type="multiple"` com valor controlado de um item e `rovingFocus={false}` para o Tab continuar andando em cada ferramenta; manter o `<nav aria-label="Ferramentas">` por fora | P2 |
| 109 | Rótulo de aba inativa na faixa night no claro | A faixa de abas do painel direito fica `bg-night` nos dois escopos; `$pg.muted` sob `mode=light` é `#5d6478` e o lint marca 2.99:1 sobre night | No board (e no app) usar o muted noturno (`$muted` / `text-muted`) nos rótulos que sentam na faixa night | P3 |

- Os hotspots de E2E (`is-active`, `layer-name`, `page`, `data-panel-toggle`, `treeitem`, `add-page`) ficaram como classes/ganchos plain.
- `ui.iconBtn` saiu de `ui.ts`; Inspector/Team/Overview ainda donos das entradas restantes.

## 2026-11-22: inspector compacto (PAP-B-022, design parcial)

Tarefa: redesenhar o inspector de cena em seções recolhíveis antes de implementar `web-legacy/src/inspector/**`. Dois frames de design (`PAP-B-022 texto escuro` / `claro`) já estão em `docs/en-US/design/boards.paprika.json`; o redraw completo no MCP em `:4777` foi pulado com o servidor compartilhado lento, e os PNGs antes/depois em `docs/en-US/assets/boards/PAP-B-022/` carregam o caso de medição.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 106 | Altura do inspector que prova o layout compacto | O `aside.right.scrollHeight` ficou em 856 px antes e depois porque a área do grid força um container alto; a altura de `#right-tabpanel` caiu de 759 para 303 px (~60%) com o nó de texto do demo em 1440×900 (`packages/e2e/b022-measure.mjs`) | Usar `panel` / `panelScroll` no script de medição (e nas notas de aceite), não só `aside.scrollHeight` | P3 |
| 107 | Boards no servidor MCP compartilhado | O `:4777` respondeu devagar durante o ticket, então só os frames de design existentes mais screenshots da runtime foram commitados; nenhum frame novo de altura fixa foi desenhado no MCP nesta passagem | Igual ao #97: um documento de boards no git que os agentes possam `load` sem depender do volume montado na porta do mantenedor | P2 |

## 2026-11-22: fantasma do elemento enquanto desenha (PAP-B-043, design first)

Tarefa: desenhar o fantasma do nó real (preenchimento/contorno/padrões) dentro da área de rascunho ao
arrastar uma ferramenta de criação, claro e escuro, depois pintá-lo a partir de `nodeStyle` em
`Canvas.tsx` sem escrever no documento até soltar. Oito frames de altura fixa em `Interfaces`
(`docs/en-US/assets/boards/PAP-B-043/`).

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 108 | Capturas de tela como arquivo | Igual ao #100/#101: `render_screenshot` só devolve o PNG em base64 no conteúdo JSON-RPC, então um script cliente teve que decodificar cada shot em `docs/en-US/assets/boards/PAP-B-043/` | Feito (2026-11-22, PAP-B-062): `path` opcional no `render_screenshot` grava o arquivo | — |
| 109 | Espaço livre para boards novos | Frames de topo já ocupam y≈0…8320 e x≈0…3000; o outline com depth 1 bastou para escolher `y=9000`, mas tickets paralelos ainda disputam a mesma faixa | Feito (2026-11-22, PAP-B-061): igual ao #103 — caixa do conteúdo, próximo lugar livre e `place: "free"` | — |

- O workspace ativo já era `Paprika - UI` / página `Interfaces`; sem `open_workspace`.
- O fantasma é `aria-hidden` e `pointer-events: none` (`data-testid="draft-ghost"`); o fantasma da seta do conector ficou fora do escopo draft-only deste ticket.

## 2026-11-22: inspector no shadcn (PAP-B-032, design first)

Tarefa: desenhar o inspector (campos compactos, seções recolhíveis, selects, ações secundárias) nos dois
escopos de tema em `127.0.0.1:4777`, depois migrar `Inspector.tsx` + `inspector/*` para `Input`, `Textarea`,
`Label`, `Select`, `Button` e `Collapsible`. Quatro frames em `docs/en-US/assets/boards/PAP-B-032/`; export dos
boards atualizado.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 110 | Capturas de tela como arquivo | Igual ao #108: `render_screenshot` só devolve PNG em base64; um script cliente decodificou em `docs/en-US/assets/boards/PAP-B-032/` | Feito (2026-11-22, PAP-B-062): `path` opcional no `render_screenshot` | — |
| 111 | Faixa livre sem disputar tickets paralelos | O outline depth 1 listava frames até y≈11820 (B-023/B-033/B-043); este ticket escolheu y=12400 / 13160 | Feito (2026-11-22, PAP-B-061): `place: "free"` em `create_nodes` (igual ao #103/#109) | — |

- `lint_design` com `rootIds` ainda conta o documento inteiro; os quatro frames nossos tinham 0 erros próprios.
- Mantida a casca compacta do campo (densidade B-022): os primitivos ficam dentro de `bg-ui-muted` sem borda própria; o `Select` Radix substituiu o `<select>` nativo (teste E2E de modo de tema atualizado para clicar a opção).
- Layers/Pages ficaram de fora (PAP-B-033 é dono desse chrome).
## 2026-11-22: forma triângulo (PAP-A-004, design first)

Tarefa: desenhar estados da toolbar / inspector / canvas para o `ShapeKind` `triangle` em `Interfaces` (claro+escuro, altura fixa), depois entregar schema, contorno, conectores, toolbar `G`, seletor do inspector e `draw_diagram`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|----------------|----------|------|
| 110 | Ferramenta da toolbar em `App.tsx` | Os paths do ticket listavam só `Canvas.tsx` para toolbar+atalho, mas `TOOLS[]` e o keydown estão em `App.tsx`; editei esse arquivo para a entrada `G` / Triangle e perguntei ao `agent:leonardo` | Manter o registro da toolbar junto dos botões, ou mover `TOOLS` para `Canvas.tsx` para os paths da raia baterem | P3 |
| 111 | Gate de `shapeDefaults` em `ops` | `ops.ts` / `ops.go` só aplicam padrões a uma lista fixa de kinds; `triangle` precisou da mesma linha (fora dos `paths` do ticket) | Derivar o gate de `ShapeKind` / `shapeDefaults` para kinds novos não tocarem em `ops` | P3 |

- Seis frames em `docs/en-US/assets/boards/PAP-A-004/`; boards reexportados via `GET /api/export` em `docs/en-US/design/boards.paprika.json` (sem `open_workspace`).
- `wasmPaintable` continua falso para nós `shape` (o DOM pinta o contorno do triângulo).
## 2026-11-22: color picker customizado (PAP-B-023, design first)

Tarefa: desenhar os estados fechado, aberto e alpha do campo de cor do inspector (claro e escuro) em
`Interfaces` antes de trocar o `input type=color` nativo por um popover. Seis frames raiz de altura fixa;
PNGs em `docs/en-US/assets/boards/PAP-B-023/`; export dos boards via `GET /api/export`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|----------------|----------|------|
| 110 | Y livre para frames de boards em paralelo | Vários tickets compartilham `Interfaces`; o outline é prosa, então colocar o PAP-B-023 exigiu exportar o documento e varrer os `y` de topo à mão (pousou em `y=11000`) | Feito (2026-11-22, PAP-B-061): caixa do conteúdo e `place: "free"`, igual ao #103 | — || 111 | Capturas como arquivo | O `render_screenshot` ainda devolve base64 no JSON; um script Node teve que decodificar cada PNG em `docs/en-US/assets/boards/PAP-B-023/` | Feito (2026-11-22, PAP-B-062): `path` opcional no `render_screenshot` (igual ao #100 / #101) | — || 112 | Escape que fecha um popover sem limpar a seleção | O `App.tsx` escuta Escape no `window` e troca a seleção; o primeiro Esc do color picker também desmontava o campo do inspector antes do foco voltar ao swatch | Ignorar Escape quando o alvo está dentro de `[data-slot="popover-content"]` / diálogo (feito neste ticket); popovers também devem dar `stopPropagation` | P2 |
- O workspace ativo já era `Paprika - UI`; sem `open_workspace`.
- O `lint_design` da página ainda aponta um erro de contraste antigo sem relação; os frames novos não acrescentaram erros.
## 2026-11-22: atalhos de proporção ao redimensionar (PAP-B-042, design first)

Tarefa: desenhar os estados livre / manter proporção / quadrado (claro e escuro) na página `Interfaces` do `Paprika - UI`, depois ligar as travas `Shift` e `Shift+Alt` e a dica no canvas em `web-legacy/src/Canvas.tsx`. Seis frames raiz de altura fixa; capturas em `docs/en-US/assets/boards/PAP-B-042/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|----------------|----------|------|
| 110 | `lint_design` limitado às raízes do ticket | Chamar `lint_design` com `rootIds` dos seis frames PAP-B-042 ainda devolveu centenas de avisos e um erro de contraste de folhas antigas na mesma página (`nodeId` fora das raízes pedidas) | Feito (2026-11-22, PAP-B-066): `rootIds` é filtro duro da subárvore (um id ausente é erro) | — || 111 | Screenshots como arquivo | Igual ao #100 / #101: `render_screenshot` só devolve base64; um script local teve que decodificar em `docs/en-US/assets/boards/PAP-B-042/` | Feito (2026-11-22, PAP-B-062): `path` opcional no `render_screenshot` | — |
- O workspace ativo já era `Paprika - UI`; `Interfaces` existia (`interfaces-pap020`); sem `open_workspace`.
- Alturas fixas de 360 px evitaram o problema de screenshot com hug; `render_screenshot` com `scale: 2` bastou para julgar as dicas.
## 2026-11-22: histórico de atividade (PAP-B-025, design first)

Tarefa: desenhar o feed de atividade (ator cor+nome, ação, tempo relativo, agrupamento de lote, marcador de desfazer/refazer) em claro e escuro antes de extrair `Activity.tsx` do Inspector. Quatro frames raiz em `Interfaces` (`PAP-B-025 feed|undo` × light/dark), altura fixa 320; PNGs em `docs/en-US/assets/boards/PAP-B-025/`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 110 | Cor do nome do agente que passe contraste no painel | Usar o azul do agente (`#3b82f6`) no ponto e no nome falhou WCAG AA em `$pg.panel2` (3.69:1); a folha manteve a cor só no ponto e `$pg.fg` no nome | Documentar que as cores de presença são para preenchimento/pontos, não para texto no painel, ou oferecer variantes seguras ao lado de `AGENT_COLORS` | P3 || 111 | `$pg.select` como tinta do marcador no modo claro | O rótulo "agora" em `$pg.select` no painel claro ficou em 3.91:1; trocar o rótulo para `$pg.fg` e deixar a linha em select corrigiu o lint sem token novo | Um `select-ink` (ou `$pg.select` mais escuro no modo claro) para texto em superfícies claras | P3 |
- `layout.padding: [6, 8]` (dois valores) é rejeitado; quatro valores ou um número só funcionam.
- A posição de desfazer/refazer vem no cliente dos rótulos iniciais `desfazer:` / `refazer:` no feed WS existente — sem mudança no servidor.

## 2026-11-22: Internacionalização en + pt-BR (PAP-B-052, design first)

Tarefa: UI web + nomes padrão seguem o idioma escolhido; detectar do navegador, trocar no app, lembrar; erros da API HTTP → inglês como o MCP. Seis frames (overview e troca de idioma × en/pt-BR × escuro/claro) desenhados via MCP; PNGs em `docs/en-US/assets/boards/PAP-B-052/`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 115 | Export das boards no volume Docker | Igual ao #113: o `:4777` guarda as pranchas; este agente commitou os PNGs do `render_screenshot` e deixou `docs/en-US/design/boards.paprika.json` para um export com DB montado no host | MCP `export_document` ou caminho de DB montado no host para agentes | P2 |
| 116 | Ligar o resto das strings do Inspector/Time | Shell, overview, páginas, camadas, zoom, ordem e multi-seleção estão no dicionário; muitos rótulos de campo do Inspector e textos do Time ainda são literais em português, embora as chaves já existam em `web-legacy/src/i18n/messages.ts` | Terminar o passe campo a campo (ou gerar rótulos do catálogo) num follow-up | P2 |
| 117 | Nome padrão do `create_page` no guia pt-BR | O fallback sem nome no core/MCP agora é inglês (`Page 1`); `guide.pt-BR.md` ainda descreve `"Página 1"` | Alinhar o guia em português ao padrão inglês (ou dizer que a UI localiza quando passa `name`) | P3 |

- Dicionários leves (sem i18next): `LocaleProvider` fora do único `TooltipProvider` para a troca de idioma não remountar as dicas.
- E2E: `pinLocale(page, "pt-BR")` em a11y/canvas/drag; `i18n.e2e.test.ts` faz smoke nos dois idiomas e no seletor.
- Hotspots (`is-active`, `add-page`, `data-testid`, roles) continuam estáveis ao idioma.

## 2026-11-22: atributos `title` → tooltips acessíveis (PAP-B-051, design first)

Tarefa: trocar todo `title` HTML em `web-legacy` pelo Tooltip shadcn (`Hint`: hover + foco, Esc fecha), mantendo `aria-label` nos botões de ícone. Três frames em `Interfaces` (`Paprika - UI`): antes/depois escuro, antes/depois claro, estados foco/Esc. PNGs em `docs/en-US/assets/boards/PAP-B-051/`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 112 | Tinta do texto vs `fill` nos boards | Preencher `fill` num nó de texto deixou `color` no padrão `#111111`; o lint comparou `color` com o próprio `fill` e marcou contraste ~1:1 na folha clara | Documentar que a tinta do texto é `color` (não `fill`) no guia / exemplos de `create_nodes` | P2 |
| 113 | Export do DB vivo dos boards | O store em `:4777` é volume Docker; este agente não teve caminho aprovado para `paprika export` no container, então só os PNGs entraram no commit | Continuar atualizando `docs/en-US/design/boards.paprika.json` a partir de um DB montado no host, ou MCP `export_document` | P2 |
| 114 | Controles desabilitados e Tooltip | O Radix não abre tooltip num botão `disabled` (sem ponteiro/foco); o excluir do overview com um só workspace e as pills de agente idle precisam de um `span` focável em volta | Anotar o padrão do span junto do `Hint` no ADR 0005 ou na galeria | P3 |

- `TooltipProvider` foi para `main.tsx` (Overview, Editor e `/ui` compartilham o delay); a toolbar flutuante deixou o provider local.
- Esc no App não limpa a seleção enquanto um tooltip está aberto (`[data-slot=tooltip-content]`).
- E2E a11y: zoom + Retângulo abrem no foco, Esc fecha, sem `title` nativo; roster de agentes asserta tooltip em vez de `title`.

## 2026-11-22: atalhos de ordem Z e seção Ordem (PAP-B-021, design first)

Tarefa: desenhar a seção **Ordem** do inspector e o mapa de atalhos de ordem Z (claro e escuro, altura fixa) na página `Interfaces` de `Paprika - UI` antes de ligar `Page Up`/`Page Down` (+ Ctrl/Cmd para frente/fundo) em `Canvas.tsx` e as quatro ações de ordem em `Inspector.tsx`. Quatro frames raiz, uma chamada `create_nodes`; PNGs em `docs/en-US/assets/boards/PAP-B-021/`; export dos boards atualizado em `docs/en-US/design/boards.paprika.json`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 110 | Desenhar em `Paprika - UI` sem `open_workspace` | O workspace já estava ativo (`list_workspaces`), então a prancha entrou sem trocar; se outro ticket tivesse deixado outro doc ativo, as opções ainda seriam pedir ao humano ou um segundo servidor (igual ao #92) | Feito (2026-11-22, PAP-B-063): `workspaceId` opcional nas ferramentas de documento | — |
- `lint_design` nos quatro frames: 0 erros; avisos `small-text` são os rótulos de 11 px da seção/chip, iguais ao app.
- Mapa de atalhos escolhido e documentado em `docs/pt-BR/canvas.md`: `Page Up`/`Page Down` = avançar/recuar, `Ctrl+Page Up`/`Ctrl+Page Down` (Cmd no macOS) = frente/fundo.

## 2026-11-22: três estilos de traçado de seta (PAP-B-045, design first)

Tarefa: desenhar cotovelo / arredondado / curva e o picker Traço do inspector em `Interfaces` antes de codar `route: "rounded"|"curve"`. Quatro frames numa página Interfaces nova; PNGs em `docs/en-US/assets/boards/PAP-B-045/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|----------------|----------|------|
| 112 | Pré-visualizar `rounded` / `curve` no servidor `:4777` ao vivo | O binário do mantenedor ainda só aceita `straight`\|`elbow`, então o `draw_diagram` recusou as rotas novas; a folha usou mocks em `path` | Publicar o schema antes de pedir redesenho no production, ou subir um `paprika serve` local do ticket | P3 |
- O workspace ativo era `Paprika - UI`; uma segunda página `Interfaces` (`interfaces-pap045`) foi criada porque o outline era grande — preferir reutilizar `interfaces-pap020` quando existir.
## 2026-11-22: vários tipos de borda (PAP-B-044, design first)

Tarefa: estender `stroke` com `style` (`solid`|`dashed`|`dotted`) e `position` (`inside`|`center`|`outside`) em frame/rect/ellipse/path/shape, depois Estilo/Posição no inspector. Quatro frames de altura fixa em `Interfaces` (`docs/en-US/assets/boards/PAP-B-044/`); export dos boards atualizado.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 113 | Id estável da página `Interfaces` entre tickets em paralelo | O workspace ativo virou `Paprika - UI` no meio do ticket; a página `interfaces` antiga sumiu e foi preciso criar outra (`id: interfaces`) enquanto outros tickets usavam `interfaces-pap020` / `interfaces-pap045` | `create_page` que reaproveita página existente pelo nome (igual ao #99) | P2 |
| 114 | Screenshots como arquivos | Igual ao #100/#101: `render_screenshot` só devolve base64 | Feito (2026-11-22, PAP-B-062): `path` opcional no `render_screenshot` | — |
- `style`/`position` padrão ficam omitidos no documento (helpers tratam ausência como sólido / posição por tipo) para round-trips e goldens não ganharem `style: "solid"` em todo stroke.
- WASM não traça dash nem reposiciona: `wasmPaintable` devolve false e o DOM pinta (crates/render intacto).
- Fecha o atrito do #99 (traço tracejado em caixas) via `stroke.style`.## 2026-11-22: steppers numéricos no inspector (PAP-B-046, design first)

Tarefa: desenhar campos numéricos puros com `±` (opacidade / peso / espessura), hug/fill e `$token` sem stepper, anel de foco e estado no mínimo (claro e escuro) antes de ligar os steppers no `Field`; seis frames raiz de altura fixa; capturas em `docs/en-US/assets/boards/PAP-B-046/`; `paprika serve` local na `:4799` porque o workspace compartilhado na `:4777` estava lotado por tickets paralelos.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 113 | Nome do parâmetro em `render_screenshot` | Passar `id` captura o canvas inteiro em silêncio (PNGs idênticos para cada frame); o contrato espera `rootId` | Recusar `id` desconhecido ou alias `id` → `rootId` no schema / handler | P2 |
| 114 | Servidor local quieto para boards em paralelo | A `:4777` compartilhada tinha folhas de outros agentes e frames empilhados em `(0,0)`; um `paprika serve --port 4799` descartável foi o caminho confiável (mesma classe do #92) | Feito (2026-11-22, PAP-B-063): `workspaceId` opcional nas ferramentas de documento para os tickets não brigarem pelo doc ativo | — |

- Avisos `small-text` do `lint_design` nos rótulos de 12 px batem com a densidade do inspector; nenhum erro novo de contraste nas seis raízes.
- Passos escolhidos conforme o ticket: opacidade `0.05`, peso `100`, senão `1`, Shift×10; validação/clamp reutilizados do PAP-B-027.

## 2026-11-22: toolbar ancorável (PAP-B-048, design first)

Tarefa: desenhar a toolbar ancorada no topo/esquerda/direita/fundo (claro e escuro) em `Interfaces` do workspace ativo `Paprica · UI`, depois implementar arraste pela alça, localStorage, menu por teclado e folga para os botões dos painéis recolhidos (PAP-B-024). Oito frames raiz de altura fixa (720×420); PNGs em `docs/en-US/assets/boards/PAP-B-048/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|----------------|----------|------|
| 112 | Nome do argumento de `render_screenshot` | Passar `id` é ignorado em silêncio (o schema só tem `rootId`); a ferramenta captura outra coisa (aqui um frame 280×220 sem relação) e todos os PNGs saem iguais | Recusar args desconhecidos, ou aceitar `id` como alias de `rootId`, e dizer isso na descrição | P2 |
| 113 | `mode` claro com tokens `$pg.*` | Frames com `mode: "light"` ainda pintavam a paleta escura de `$pg.*` porque `modes.light` neste servidor só tinha `$ui.*`; foi preciso redesenhar o claro com cores literais | Documentar quais prefixos entram nos modos de tema, ou semear `$pg.*` no `light` quando o workspace de boards é criado | P2 |
| 114 | Screenshots como arquivo | Igual ao #101: só base64; um script local gravou `docs/en-US/assets/boards/PAP-B-048/` | `path` opcional no `render_screenshot` | P3 |

- O workspace ativo já era `Paprica · UI`; usei o `page#interfaces` existente sem `open_workspace`.
- Os botões dos painéis recolhidos se afastam com `[&_[data-panel-toggle=left]]:left-14` a partir do `App.tsx` quando a toolbar compartilha a borda — sem mudar `PanelResizer.tsx` (fora dos paths do ticket).
## 2026-11-22: combobox de fontes do sistema (PAP-B-047, design first)

Tarefa: desenhar os estados fechado e aberto do FontPicker (claro e escuro) em `Interfaces`, depois trocar o `fontFamily` em texto livre nos nós de texto por um combobox shadcn. Quatro frames de altura fixa; PNGs em `docs/en-US/assets/boards/PAP-B-047/`; export dos boards atualizado.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 115 | Screenshots como arquivos | Igual ao #108: `render_screenshot` devolve só base64; `scripts/draw-pap-b-047.mjs` decodificou em `docs/en-US/assets/boards/PAP-B-047/` | Feito (2026-11-22, PAP-B-062): `path` opcional no `render_screenshot` | — |
| 116 | Faixa livre numa página Interfaces cheia | O outline depth 1 termina perto de y≈13580 (A-004 / B-032); este ticket usou y=13800 | `place: "free"` em `create_nodes` (igual a #103/#109/#111) | P3 |
- Local Font Access fica atrás de um botão explícito — abrir o popover nunca chama `queryLocalFonts`.
- `cmdk` 1.1.1 fixado para o primitivo Command (lista de dependências do ADR 0005).
## 2026-11-22: drag and drop reparent + soltar arquivo (PAP-B-049, design first)

Tarefa: desenhar estados de reparent / inserção em auto-layout / reordenação em Camadas / soltar arquivo (claro e escuro) em `Interfaces`, depois ligar o DnD do canvas + linhas de Camadas + importação de arquivo do SO em `web-legacy`. Oito frames raiz de altura fixa; PNGs em `docs/en-US/assets/boards/PAP-B-049/`; export dos boards atualizado via `GET /api/export`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 110 | Nome do workspace ativo | O ticket pedia `Paprika - UI`; o servidor vivo tinha `Paprica · UI` (typo/renome) com outros tickets já desenhando na página `interfaces` | Aceitar nomes próximos como o workspace de UI, ou fixar o id no payload da assign | P3 |
| 111 | Corrida de `create_page` em Interfaces | Chamar `create_page` enquanto outro agente também garantia `Interfaces` gerou páginas vazias duplicadas além de `page#interfaces` | `create_page` idempotente por nome (igual ao #99) | P2 |
| 112 | Y livre entre boards paralelos | Frames do PAP-B-051 já estavam em y≈40; PAP-B-049 precisou ser movido depois para y=1100+ | Bbox no outline / `place: "free"` (igual ao #103 / #110) | P3 |
| 113 | Screenshots como arquivos | `render_screenshot` ainda devolve base64 no conteúdo MCP; decode local para `docs/en-US/assets/boards/PAP-B-049/` | Feito (2026-11-22, PAP-B-062): `path` opcional no `render_screenshot` | — |
| 114 | Typecheck quebrado no main | `ui.ts` perdeu `activity*`/`actions` no merge `3f0bda1`; Inspector ainda citava `ActivityEntry`/`Bot`; ColorField tinha `hex` indefinido | Proteger merge de `ui.ts` / religar Activity; este PR restaurou o mínimo para o `pnpm check` rodar | P1 |

- Desenhou no ativo `Paprica · UI` / página `interfaces` sem `open_workspace` depois de consultar o mantenedor sobre o nome.
- DnD do canvas só em `Canvas.tsx`; DnD HTML5 das Camadas em `Layers.tsx`; E2E em `drag.e2e.test.ts`.

## 2026-11-23: filho absoluto no auto-layout (PAP-B-069, design first)

Tarefa: desenhar o interruptor "Ignorar layout" do inspector (desligado, ligado, escuro) e uma linha com um selo no próprio x/y, na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`), antes de adicionar `layoutPositioning`. Quatro frames de tamanho fixo; PNGs em `docs/en-US/assets/boards/PAP-B-069/`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 117 | Vermelho da marca como texto no fundo noturno | `$ui.primary` (`#c8401f`) sobre `$ui.bg` dá 3.54:1, então os kickers escuros falharam no `lint_design` até a tinta virar `#ffd2c9` | Um token de tinta clara para o vermelho da marca nas superfícies noturnas (o modo claro já passa) | P2 |
| 118 | Screenshots no repositório | `render_screenshot` com `path` grava no volume do servidor (`/data/screenshots/...`) e devolve esse caminho mais `/api/screenshot/<id>`; o PR ainda copia o PNG com curl | Documentar que `path` é relativo ao diretório de screenshots do servidor, ou aceitar um caminho num diretório do host | P3 |

- Endereçou o workspace pelo id de `list_workspaces`. Não chamou `open_workspace`. Usou a página `interfaces` que já existia (há uma segunda página também chamada Interfaces).
- O frame de comportamento é um mock: o servidor vivo ainda não aceita `layoutPositioning`, então o selo é um irmão posicionado por x/y, não um filho absoluto de verdade da linha.
- `lint_design` nos quatro roots: 0 erros e 0 avisos depois de encurtar a dica do estado ligado e deixar os campos em hug.

## 2026-11-23: raio por canto (PAP-B-070, design first)

Tarefa: desenhar os controles de cantos ligados e soltos, mais um cartão de amostra, na página `Interfaces` do workspace `Paprica · UI` (`workspaceId`, sem `open_workspace`) antes de implementar `radius` como um comprimento ou `[tl, tr, br, bl]`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|----------------|----------|------|
| 117 | Screenshot de um frame | `render_screenshot` recebe `rootId`. Passar `id` é ignorado e a ferramenta devolve a primeira página (aqui, o frame "clamp dark" do PAP-B-046) sem erro | Recusar nomes de argumento desconhecidos, ou citar `rootId` no erro quando o caller manda `id` | P3 |
| 118 | Ver quatro cantos diferentes no servidor que está no ar | `create_nodes` com `radius: [1, 2, 3, 4]` falhou: `expected number, received array`. A amostra teve de ser um path até esta mudança entrar | O servidor em execução só passa a aceitar o raio novo depois deste build | — |

## 2026-11-23: design dos apontamentos (design first, thread na nuvem)

Tarefa: desenhar a proposta de "apontar um elemento ou área e dizer ao agente o que fazer" (5 quadros: canvas, compositor, painel, contrato MCP, fluxo), primeiro num `paprika serve` na nuvem e depois no Paprika local do mantenedor em `Paprica · UI` (página nova, `workspaceId` em toda escrita, workspace ativo intocado). PNGs em `docs/en-US/assets/boards/agent-pins/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 118 | Saber que `lineHeight` é razão | Mandei `lineHeight: 18` (px); o `create_nodes` recusou com "Too big: expected number to be <=10". O guia só diz `lineHeight (n \| "$token")` | Dizer "multiplicador do fontSize (1.4)" no guia e no erro | P3 |
| 119 | Screenshot de um quadro | `render_screenshot {nodeId}` devolveu a página inteira: o nome certo é `rootId` e o argumento desconhecido foi ignorado em silêncio, então cinco fotos "do quadro" saíram iguais | Recusar argumentos desconhecidos (ou avisar), como as ferramentas de escrita | P2 |
| 120 | Usar o Chromium do ambiente | `PAPRIKA_CHROMIUM=/opt/pw-browsers/chromium-1243/.../chrome` ainda foi recusado ("build 1243 is installed, but Playwright expects build 1255"); um symlink sem a revisão no caminho funcionou | `PAPRIKA_CHROMIUM` explícito pula a checagem de revisão (só avisa) | P2 |
| 121 | Desenhar num workspace sem mexer nos tokens dele | Para gravar os quadros em `Paprica · UI` tive de escrever as cores literais, porque `set_tokens` ali poderia sobrescrever tokens do mantenedor com o mesmo nome | `set_tokens {onlyMissing: true}` ou aviso listando os tokens sobrescritos | P3 |

- `workspaceId` em `create_page`/`create_nodes` funcionou bem: os quadros foram para `Paprica · UI` com o canvas parado no workspace ativo do mantenedor.
- `create_page {ensure: true}` + `place: "free"` posicionou os cinco quadros sem sobreposição e sem coordenadas à mão.

## 2026-11-23: arquivar workspaces (PAP-B-071, design first)

Tarefa: desenhar a ação de arquivar na overview e o filtro Arquivados (inglês escuro, arquivados escuro, português claro) em `Interfaces` de `Paprica · UI` (`cmio9n368k`, página `interfaces`) antes de implementar archive/unarchive. Quatro frames de altura fixa em x=6400; PNGs em `docs/en-US/assets/boards/PAP-B-071/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|----------------|----------|------|
| 122 | O workspace de UI nomeado no ticket | O payload pedia `Paprika - UI`. O workspace vivo é `Paprica · UI`. A correção do supervisor chegou depois do claim | Fixar o id do workspace no payload da assign (igual ao #110) | P3 |
| 123 | Um lugar livre em `Interfaces` | `get_document_outline` de `page#interfaces` devolveu `content` 0×0 e `next` 0,0 mesmo com vários frames na página, então `place: "free"` não serviu | A caixa de conteúdo da página deveria incluir os frames filhos | P2 |
| 124 | MCP durante um restart | As primeiras chamadas voltaram corpo vazio enquanto a `:4777` reiniciava; uma nova tentativa curta listou os workspaces | Manter o aviso de restart no ticket; clientes devem repetir uma resposta vazia | P3 |

- Endereçou o board por `workspaceId` e não chamou `open_workspace`.
- `lint_design` apontou a fileira de ações em português saindo de um card de 300px (`layout-overflow`); alargar o card para 360 limpou o aviso.

## 2026-11-23: implementação dos apontamentos

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 125 | Adicionar ferramentas ao contrato por script | `server/contract/mcp.json` é formatado à mão (linhas com `,` soltas, layouts misturados), então reserializar reescreve milhares de linhas; quatro ferramentas e o campo `openPins` em 22 outputSchemas tiveram de entrar como texto | Normalizar o arquivo uma vez (um formatador JSON, checado na CI) para as próximas edições virarem diffs pequenos | P3 |
| 126 | Saber que o humano deixou um pedido | Antes dos apontamentos, o "faça isto aqui" do humano só chegava ao agente pelo chat | Feito aqui: `list_pins` e `openPins` nos resultados de escrita | — |

## 2026-11-23: canvas em branco com escritas paralelas (PAP-B-067, design first)

Tarefa: desenhar a casca do error boundary (escuro e claro) na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`, frames `che1eu41kh` e `ushnfauvoy`) antes de manter a casca do editor quando um render lança.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 127 | `layout.padding` como tupla de 2 números | `create_nodes` recusou com `op[0]: invalid node: layout.padding: Invalid input`. O erro não disse que só um número ou quatro valores são válidos. Todo padding virou um número só | Citar as formas aceitas nesse erro (um número, ou `[topo, direita, baixo, esquerda]`). O guia já diz isso (#89); a recusa ainda não | P2 |

## 2026-11-23: colapso das seções do inspector (PAP-B-088, design first)

Tarefa: desenhar os estados aberto, no meio do deslize, fechado e com movimento reduzido de uma seção do inspector na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes de corrigir o flick. Quatro frames de altura fixa em y=3600 (`b088-open`, `b088-mid`, `b088-closed`, `b088-reduce`). PNGs em `docs/en-US/assets/boards/PAP-B-088/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 128 | A página chamada `Interfaces` | `find_nodes` devolveu duas páginas com esse nome: `page#interfaces` (os boards) e uma vazia `page#h6jut017rv` | Desambiguar nomes de página repetidos no `find_nodes`, ou devolver no cabeçalho do outline só a que tem filhos | P3 |
| 129 | O arquivo do screenshot no host | `render_screenshot` com `path` gravou `/data/screenshots/PAP-B-088/*.png` dentro do container do servidor. O repositório no host não viu o arquivo; o PNG teve de ser baixado pela `url` (`/api/screenshot/<id>`) | Devolver um caminho do host quando o servidor roda no Docker, ou documentar que `path` é o filesystem do servidor e a `url` é a saída | P2 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #123, ainda aberto: `get_document_outline` de `page#interfaces` devolveu `content` 0×0 e `next` 0,0, então os frames foram posicionados varrendo o `y` de profundidade 1 (pousaram em y=3600).
- `lint_design` nos quatro frames ficou limpo depois que os chevrons foram para 12px. O corpo cortado no meio do deslize precisou de `lintIgnore: ["layout-overflow"]` porque o corte é o frame.

## 2026-11-23: hierarquia e o menu de camadas (PAP-B-090, design first)

Tarefa: desenhar a pilha de camadas do clique direito (português claro, inglês escuro) na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes de Enter / Tab / Ctrl+clique e do menu. Frames `b090light` e `b090dark` em y=4800. PNGs em `docs/en-US/assets/boards/PAP-B-090/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 130 | Tinta num nó de texto | `fill` pintou a caixa do texto. A cor do glifo ficou no padrão `#111111`, então o contraste disse `1.07:1` e não avisou que o campo do glifo é `color` | Citar as duas cores na mensagem de contraste e dizer que o glifo lê `color` | P2 |
| 131 | A URL do screenshot no bloco de texto | O texto de `render_screenshot` foi só `1520×884px`. A URL estava em `structuredContent.url` (e no bloco de imagem, quando `path` é omitido) | Repetir `url` no bloco de texto | P3 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #128, ainda aberto: `find_nodes` ainda devolve duas páginas chamadas `Interfaces`.
- A caixa `content` no fim do outline do documento inteiro era de outra página. O lugar livre foi o y abaixo dos frames do PAP-B-089 (4200 + 460), então estes pousaram em y=4800.
- `lint_design` nos dois frames ficou limpo em warning e acima depois que os glifos foram para `color` e o título do card escuro usou `#141827` no card branco.

## 2026-11-23: alças que acompanham a rotação (PAP-B-091, design first)

Tarefa: desenhar a seleção antes e depois de acompanhar a caixa rotacionada, claro e escuro, na página `Interfaces` do workspace `Paprica · UI` (`cmio9n368k`). Frames `b091-before-light`, `b091-after-light`, `b091-before-dark`, `b091-after-dark`. PNGs em `docs/en-US/assets/boards/PAP-B-091/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 132 | A página chamada `Interfaces` | O outline lista `page#iutnyc26zo` ("Página 1") antes de `page#interfaces`. Pegar o primeiro `page#` colocou os quatro frames na página errada; `move_nodes` para `interfaces` corrigiu | Colocar o nome da página na mesma linha do id de um jeito que uma varredura de profundidade 1 não confunda, ou recusar um pai que não seja a página pedida | P2 |
| 133 | Cantos iguais à rotação pintada | `get_bounds` girava a caixa com o sinal oposto ao `rotate()` do CSS e ao render vello, então uma alça nesses cantos ficava fora dos pixels | Feito nesta mudança: os cantos do `layout` usam a matriz do CSS em TypeScript e Go | — |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #123, ainda aberto: a caixa de conteúdo de `page#interfaces` é 0×0, então o `y` veio de uma varredura de profundidade 1 (11880).
- Igual ao #129, ainda aberto: o `path` do `render_screenshot` fica dentro do servidor. Os PNGs foram decodificados dos bytes da imagem no resultado da ferramenta.
- `lint_design` ficou limpo depois de `lintIgnore` no texto da medida (`contrast`, o badge é um irmão que o texto não vê) e nas alças soltas (`detached-sibling`).

## 2026-11-23: várias sombras, outline e filtros (PAP-B-080, design first)

Tarefa: desenhar o inspector de efeitos e uma prévia (escuro e claro) na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes de aceitar lista de sombras, sombra interna, outline, filter e backdropFilter. Frames `b080-fx-dark`, `b080-pv-dark`, `b080-fx-light`, `b080-pv-light` em y=7760. PNGs em `docs/en-US/assets/boards/PAP-B-080/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 134 | Um script de design num worktree novo | `@modelcontextprotocol/sdk` não está instalado na raiz, então o script não importa o cliente. JSON-RPC cru por HTTP funcionou | Documentar um trecho MCP sem dependência, ou depender do SDK na raiz | P3 |
| 135 | O handshake MCP | `notifications/initialized` voltou method not found. Só o `initialize` bastou para `tools/call` | Clientes devem tolerar a notificação `initialized` ausente | P3 |
| 136 | Títulos de seção em 11px | `lint_design` em `b080-fx-dark` apontou small-text nos títulos (Sombras, Contorno, Filtro, Filtro de fundo) | Mocks do inspector devem usar pelo menos 12px | P3 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #128: duas páginas chamadas Interfaces. O script prefere `page#interfaces`.
- Igual ao #123, ainda aberto: o posicionamento varreu o `y` de profundidade 1 (primeiro passe com fundo em 6680, redesenho em 7760 depois de encurtar os rótulos). Com `rootId`, o outline trouxe coordenadas.
- `render_screenshot` sem `path` devolveu o PNG num bloco de imagem em base64, então os arquivos do host foram gravados direto (#129).
- Rótulos em 12px com largura 52 cabem (Exp, Tipo, Sat). Os títulos de seção em 11px ainda avisam.

## 2026-11-23: alinhar, envolver e revelar (PAP-B-089, design first)

Tarefa: desenhar o inspector da seleção múltipla (alinhar, distribuir, envolver num frame) e as ações de revelar nas camadas (mostrar todos, destravar todos, cadeado por linha) na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes de implementar. Dois frames em y=4200 (`pap089lroot`, `pap089droot`). PNGs em `docs/en-US/assets/boards/PAP-B-089/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 137 | Texto na cor primária sobre um card escuro | O rótulo de travado usou `$ui.primary` (`#c8401f`) em `$ui.card` e o `lint_design` acusou contraste 3,12:1 | Reservar `$ui.primary` para preenchimento; usar `$ui.destructiveText` ou `$ui.fg` para texto sobre `$ui.card` no tema escuro | P3 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual a #123 e #128, ainda aberto: `get_bounds` em `page#interfaces` devolveu caixa de conteúdo vazia, e uma segunda página vazia também se chama `Interfaces` (`h6jut017rv`). Os frames foram posicionados lendo `x`/`y` de profundidade 1 (pousaram em y=4200).
- `lint_design` nos dois frames ficou limpo depois que o rótulo travado passou a `$ui.destructiveText`.

## 2026-11-23: gradientes estruturados e OKLCH (PAP-B-081, design first)

Tarefa: desenhar o inspector de preenchimento, as alças no canvas e o seletor OKLCH, claro e escuro, na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes de implementar `gradient` e o parser de cor. Frames em y=5400 e y=5960. PNGs em `docs/en-US/assets/boards/PAP-B-081/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 137 | Um vão livre abaixo dos boards | `get_bounds` na página `interfaces` devolveu caixa de conteúdo 0×0 e próximo ponto `0,0`, enquanto os filhos passam de x 8000 e y 5200 | Devolver a união dos filhos quando a página não tem caixa | P2 |
| 138 | Um botão elipse dentro de um frame com auto layout | `create_nodes` rejeitou o lote inteiro: `unknown fields for ellipse: layoutPositioning` | O erro está certo; o guia deveria dizer que o campo só existe em nós que entram no fluxo | P3 |
| 139 | Um modo escuro no mock | `mode: "dark"` acusou unknown-mode. Os tokens base já são o tema escuro; só existe `light` | Documentar que o conjunto base é o tema escuro em `Paprica · UI` | P3 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #128: duas páginas chamadas Interfaces. Usou `interfaces` (a que tem filhos), não a página vazia.
- Igual ao #129: `render_screenshot` gravou em `/data/screenshots` do servidor. Os PNGs foram copiados da URL devolvida.
- Oito rótulos de 11px avisaram small-text. Os boards não foram redesenhados em 12px.

## 2026-11-23: tokens tipados e desvincular (PAP-B-082, design first)

Tarefa: desenhar coleções de tokens (claro e escuro) e desvincular (claro e escuro) na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes de tokens tipados, coleções nomeadas e `detach_tokens`. Frames `b082tokl`, `b082tokd`, `b082detl`, `b082detd` em y=6680. PNGs em `docs/en-US/assets/boards/PAP-B-082/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 140 | O arquivo do screenshot no host | `render_screenshot` com `path` gravou dentro do filesystem do servidor (`/data/screenshots/PAP-B-082/*.png`). As cópias do host saíram de `url` (`/api/screenshot/<id>`) | Igual ao #129: documentar que `path` fica no servidor e que `url` é a saída | P2 |
| 141 | Cor de abertura num frame escuro | `$ui.primary` no fundo escuro deu 3.54:1. `lint_design` apontou contraste nos kickers | Manter a amostra conhecida (`#ffd2c9`) no guia para texto no canvas escuro | P3 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #128, ainda aberto: `find_nodes` devolve duas páginas chamadas `Interfaces`. Os frames foram para `page#interfaces`.
- Igual ao #123, ainda aberto: `get_document_outline` dessa página trouxe `content` 0×0 e `next` 0,0, então y=6680 veio de uma varredura de profundidade 1 abaixo dos frames que já estavam na página.
- `lint_design` nos quatro frames ficou limpo depois que os kickers foram para `#ffd2c9`.

## 2026-11-23: constraints quando o pai redimensiona (PAP-B-084, design first)

Tarefa: desenhar os eixos de constraint do inspector (escuro: direita/topo, claro: escala/centro) e o antes/depois de um pai que alarga, na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes de adicionar `constraints`. Três frames em y=9120 (`papb084-inspector-dark`, `papb084-inspector-light`, `papb084-behavior`). PNGs em `docs/en-US/assets/boards/PAP-B-084/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 142 | Um lugar livre em `Interfaces` | Ainda aberto: `get_document_outline` de `page#interfaces` devolveu `content` 0×0 e `next` 0,0. As caixas de profundidade 1 terminavam perto de y=8960, então os frames foram para y=9120 | Igual à linha aberta: a caixa de conteúdo da página deveria incluir os frames filhos | P2 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- O frame de comportamento é um mock: o servidor vivo ainda não aceita `constraints`, então os retângulos de antes/depois estão em x/y.
- `lint_design` nos três roots: 0 erros e 0 avisos.
## 2026-11-23: semântica web e converter em caminho (PAP-B-087, design first)

Tarefa: desenhar o inspector da raiz (link, largura mínima, largura máxima), uma imagem decorativa com `$asset` e o item "Converter em caminho" no menu de contexto, na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`), antes de implementar. Frames em y=11360. PNGs em `docs/en-US/assets/boards/PAP-B-087/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 147 | Rótulos de seção em 11px | O `lint_design` nos três quadros acusou small-text em rótulos e notas de 11px | Mocks do inspector deveriam usar pelo menos 12px (igual a #136) | P3 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual a #128: duas páginas chamadas Interfaces. O script usou `page#interfaces`.
- Igual a #123, ainda aberto: a caixa de conteúdo de `page#interfaces` é 0×0, então o `y` veio de uma varredura de profundidade 1 (11360).
- Igual a #129: o `path` do `render_screenshot` fica no servidor. Os PNGs foram decodificados dos bytes de imagem do resultado da ferramenta.

## 2026-11-23: trechos de texto (PAP-B-085, design first)

Tarefa: desenhar o texto pintado, o editor no canvas e a dica do inspector na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes de `runs` em nós de texto. Frames `b085-painted`, `b085-editor`, `b085-inspector` em y=10840. PNGs em `docs/en-US/assets/boards/PAP-B-085/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 143 | O texto de `create_nodes` como JSON | O texto da ferramenta é JSON mais uma linha legível por raiz, então `JSON.parse` do texto inteiro falha depois que os nós já existem | Devolver um único valor JSON, ou documentar que o cliente lê o primeiro valor | P2 |
| 144 | Desenhar `runs` e itálico no board ao vivo | O servidor em `:4777` ainda rejeita `runs` e `italic`, então o board simula com nós de texto separados, uma face Georgia e um sublinhado de 1px | Esperado até este build ser o que serve o MCP | — |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #123, ainda aberto: a caixa de conteúdo de `page#interfaces` é 0×0, então o `y` veio de uma varredura de profundidade 1 (10840).
- Igual ao #129: os bytes de `render_screenshot` foram gravados nos PNGs a partir do resultado da ferramenta.
- A linha do preço quebrou até o frame ficar com 720 de largura e o nó do preço com 160×40. O nome do workspace é `Paprica · UI`.

## 2026-11-23: props, slots e instâncias aninhadas (PAP-B-086, design first)

Tarefa: desenhar props, um slot, uma instância com valores e um botão aninhado num card, na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes da mudança no modelo. Quatro frames (`papb086-props-dark`, `papb086-props-light`, `papb086-instance`, `papb086-nested`). PNGs em `docs/en-US/assets/boards/PAP-B-086/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 145 | Rótulos que cabem no frame | Os primeiros screenshots cortaram `size` porque os textos da linha estavam em x=0 dentro de um frame com raio 12 | Recuar os textos (x=16) antes de fotografar | — |
| 146 | Uma página chamada Interfaces | `find_nodes` ainda devolve duas páginas chamadas `Interfaces`. Os frames foram para `page#interfaces`; `h6jut017rv` está vazia | Igual à linha aberta: uma página por nome, ou o outline dizer qual está vazia | P2 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #123, ainda aberto: `get_document_outline` de `page#interfaces` devolveu `content` 0×0 e `next` 0,0. Os frames foram para y=9800, abaixo do conteúdo que uma varredura de profundidade 1 já mostrava.

## 2026-11-23: roster condensado (PAP-B-073, design first)

Tarefa: desenhar a pílula fechada e a lista aberta de ativos e ociosos, claro e escuro, na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes de mudar `AgentCursors.tsx`. Frames `b073dark` e `b073light` em y=12760. PNGs em `docs/en-US/assets/boards/PAP-B-073/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 148 | Texto branco sobre um selo azul | A palavra era um nó de texto ao lado de um retângulo azul. O `lint_design` mediu contra o canvas claro (1,21:1) e ignorou o retângulo por baixo | O contraste do texto deve usar o preenchimento pintado por cima sob os glifos, não só o pai | P3 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual a #123 e #128, ainda aberto: a caixa de conteúdo de `page#interfaces` é vazia, e uma segunda página também se chama Interfaces. Os fundos de profundidade 1 colocaram os frames em y=12760.
- Aninhar o rótulo dentro do frame do selo limpou o contraste. O `lint_design` nos dois frames ficou sem erros nem avisos.

## 2026-11-24: alças de gap e padding (PAP-B-092, design first)

Tarefa: desenhar as barras de espaço num frame com auto layout selecionado antes de codificá-las, na página `Interfaces` do workspace `Paprica · UI` (`cmio9n368k`). Quatro frames (`b092-before-light`, `b092-after-light`, `b092-before-dark`, `b092-after-dark`) em y=13600. PNGs em `docs/en-US/assets/boards/PAP-B-092/`. `lint_design` nessas raízes: 0.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 147 | `paprika export --db` do board que o script acabou de desenhar | O banco está no volume do compose, não num arquivo no host. O workspace ativo já era `Paprica · UI`, então `GET /api/export` é esse documento e foi gravado em `docs/en-US/design/boards.paprika.json` | Igual ao #100 / #113: uma ferramenta `export_document` com `workspaceId`, ou um caminho no host para o volume | P2 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #123, ainda aberto: `get_document_outline` de `page#interfaces` devolveu caixa de conteúdo 0×0, então o `y` veio de uma varredura de profundidade 1 (fundo máximo 13440, frames em 13600).
- Igual ao #129: os bytes de `render_screenshot` foram gravados nos PNGs a partir do resultado da ferramenta.

## 2026-11-24: construção ao vivo no canvas (PAP-B-074, design first)

Tarefa: desenhar o rótulo "trabalhando", o passo de contorno e depois conteúdo, e o botão de código (fechado e aberto), claro e escuro, na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes de `BuildCode` e do replay. Frames `b074dark` e `b074light` em y=14440. PNGs em `docs/en-US/assets/boards/PAP-B-074/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 149 | Tinta branca no azul de agente `#3b82f6` | O rótulo estava dentro do selo azul e o `lint_design` acusou 3,68:1. Aninhar não mudou: branco nesse azul fica mesmo abaixo de 4,5:1 | Continuar usando `agentInk` (o noturno `#141827` ganha no `#3b82f6`) para texto sobre a cor de um agente | P3 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #123, ainda aberto: a caixa de conteúdo de `page#interfaces` é 0×0, então o `y` veio de uma varredura de profundidade 1 (14440).
- Igual ao #129: os PNGs foram gravados a partir dos bytes de imagem do resultado da ferramenta.
- `raw-color` ficou em info. Os mocks não foram redesenhados em tokens.
- Depois do selo, a etiqueta do cursor e o botão aberto passaram para `#141827`. O `lint_design` nos dois frames ficou sem erros nem avisos.

## 2026-11-24: conta-gotas, pontas de seta e formas novas (PAP-B-093, design first)

Tarefa: desenhar o conta-gotas, as alças das pontas e os três contornos novos antes de codificá-los, na página `Interfaces` do workspace `Paprica · UI` (`cmio9n368k`). Quatro frames (`b093-shapes-light`, `b093-shapes-dark`, `b093-interact-light`, `b093-interact-dark`) em y=15240. PNGs em `docs/en-US/assets/boards/PAP-B-093/`. `lint_design` nessas raízes: 0. Cilindro, paralelogramo e nuvem foram desenhados com rect/ellipse/path porque esses `ShapeKind` ainda não existiam.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 150 | `paprika export --db` do board que o script acabou de desenhar | Igual ao #147: o banco está no volume do compose. O workspace ativo já era `Paprica · UI`, então `GET /api/export` foi gravado em `docs/en-US/design/boards.paprika.json` | Igual ao #100: uma ferramenta `export_document` com `workspaceId` | P2 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #123, ainda aberto: a caixa de conteúdo de `page#interfaces` é 0×0, então o `y` veio de uma varredura de profundidade 1 (fundo máximo 15060, frames em 15240).
- Os bytes de `render_screenshot` foram gravados nos PNGs a partir do resultado da ferramenta.

## 2026-11-24: colar e soltar uma imagem raster (PAP-B-078, design first)

Tarefa: desenhar colar e soltar uma foto no canvas, claro e escuro, antes de codificar, na página `Interfaces` (`interfaces`) do workspace `Paprica · UI` (`cmio9n368k`). Quatro frames (`b078-paste-light`, `b078-drop-light`, `b078-paste-dark`, `b078-drop-dark`) em y=15720. PNGs em `docs/en-US/assets/boards/PAP-B-078/`. Depois de corrigir contraste e texto pequeno (`#fff7f2` nas legendas escuras, alt em 12px), o `lint_design` nessas raízes ficou com 0 erros e 0 avisos.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 151 | Abrir o board de design `Paprica · UI` no servidor em `127.0.0.1:4777` | `list_workspaces` devolveu só `PAP-B-052 i18n` (`imo442j45j`). O board não estava nesse banco | `import_document` de `docs/en-US/design/boards.paprika.json` restaurou o workspace `cmio9n368k` sem `open_workspace`. O canvas ativo continuou `imo442j45j`, e as chamadas seguintes endereçaram o board por `workspaceId` | P2 |

- `list_workspaces` mais `workspaceId` funcionou. `open_workspace` não foi chamado.
- O outline de profundidade 1 de `page#interfaces` devolveu um fundo real (15560), então os frames foram para y=15720. Uma segunda página ainda se chama Interfaces (`h6jut017rv`); os frames estão em `interfaces`.
- Os bytes de `render_screenshot` foram gravados nos PNGs a partir do resultado da ferramenta. `update_nodes` corrigiu o lint sem redesenhar os frames.

## 2026-11-24: pastas, miniaturas ao vivo e camada de referência (PAP-B-094, design first)

Tarefa: desenhar a visão geral com pastas e miniaturas ao vivo, e uma referência travada sob um frame ao lado da comparação, antes de codificar, na página `Interfaces` do workspace `Paprica · UI` (`cmio9n368k`). Quatro frames (`b094-overview-light`, `b094-overview-dark`, `b094-reference-light`, `b094-reference-dark`) em y=16400. PNGs em `docs/en-US/assets/boards/PAP-B-094/`. `lint_design` nessas raízes: 0 depois do ajuste abaixo.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 151 | Rótulo escuro de "Novo workspace" com contraste, e um card que caiba no frame | A primeira passada usou `#fffaf7` sobre `#e07a5f` (2.85:1) e pôs o card solto em y=368 num frame de 520, então ele cortava | Tinta `#141827` nesse acento, e frame de 560. Igual ao #123: a caixa de conteúdo da página é 0×0, então o `y` veio de uma varredura de profundidade 1 (fundo máximo 16240, frames em 16400) | — |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Os bytes de `render_screenshot` foram gravados nos PNGs a partir do resultado da ferramenta.
## 2026-11-24: fio do apontamento e sair do time (PAP-B-075, design first)

Tarefa: desenhar o fio do apontamento (respostas de pessoas e agentes, compositor) e a linha de sair do time, claro e escuro, na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`) antes da mudança no canvas. Frames `b075-light` e `b075-dark`. PNGs em `docs/en-US/assets/boards/PAP-B-075/`. Depois de aninhar os rótulos, `lint_design` nos dois frames: 0 erros, 0 avisos, só info de `raw-color`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 151 | `scaledMock` dispensar contraste num mock | `scaledMock: true` na raiz não dispensou o contraste. Nove erros a 1,00:1: texto branco e de destaque era irmão do selo colorido, então a checagem mediu contra o card | O contraste deve usar o preenchimento pintado por cima sob os glifos (igual ao #148). O `scaledMock` deveria dizer quando não se aplica | P3 |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual ao #123, ainda aberto: a caixa de conteúdo de `page#interfaces` é 0×0, então o `y` veio de uma varredura de profundidade 1 (primeira passada, fundo máximo 15760, frames em 15920; o redesenho do contraste caiu em 16240 porque os frames antigos ainda estavam nessa varredura).
- Igual ao #129: os PNGs foram gravados a partir dos bytes de imagem do resultado da ferramenta.
- Aninhar o número, as iniciais e "Responder" dentro de um frame com preenchimento `#141827` limpou os erros de contraste. O board não foi exportado.

## 2026-11-24: rótulo estável do renderizador (PAP-B-098, design first)

Tarefa: desenhar o rótulo do botão antes de manter o renderizador WASM vivo, na página `interfaces` do workspace `Paprica · UI` (`cmio9n368k`). Dois frames (`b098-light`, `b098-dark`) em y=17600: `DOM` em repouso, `DOM` carregando com um ponto e `aria-busy`, `GPU` ou `CPU` quando pronto. `lint_design` nessas raízes: 0 depois que a palavra GPU no escuro saiu de `#c8401f`. Os frames ficam nesse board; os paths da tarefa não incluem `docs/en-US/assets`, então os PNGs vão no PR.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 151 | Lint só dos frames novos | `lint_design` foi chamado com `ids`. Essa chave não está no schema, então a chamada revisou o documento inteiro (24 erros de contraste e centenas de avisos de outros tickets) | Chave desconhecida deveria falhar a chamada. O campo que limita o lint é `rootIds` | P2 |
| 152 | `GPU` no chip escuro | `#c8401f` sobre `#1e2336` dá 3,12:1. O rótulo escuro passou para `#ffb4a6` | O controle no app continua em `text-accent` sobre o chip claro do zoom | — |

- Endereçou o board por `workspaceId` `cmio9n368k` e não chamou `open_workspace`.
- Igual a #123 e #146, ainda aberto: a caixa de conteúdo de `page#interfaces` é 0×0, e uma segunda página também se chama Interfaces (`h6jut017rv`, vazia). O `y` veio de uma varredura de profundidade 1 (fundo máximo 17380, frames em 17600).
- Igual ao #129: os bytes de `render_screenshot` vieram do resultado da ferramenta. `path` gravaria dentro do servidor.
- Igual ao #150: `docs/en-US/design/boards.paprika.json` não foi atualizado. O banco está no volume do compose, e esse arquivo está fora dos paths desta tarefa.

## 2026-11-24: landing de marketing traçada de um wireframe (PAP-B-101)

Tarefa: desenhar uma landing de 1280 e a variante de 390 para um produto fictício (Nimbo, um monitor de ar interno) num workspace novo, traçar um wireframe desenhado aqui com a camada de referência e comparar o screenshot com esse wireframe. Workspace `Estabilização · Média (cursor-2)` (`3o3plhdq15`), página `nimbo`, frames `desk` e `mob`. `open_workspace` não foi chamado. Undo e redo do último lote voltaram verdadeiros (`version` 14 e depois 15).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 153 | Entrelinha em pixels | Igual ao #118, ainda aberto. `create_nodes` com `lineHeight: 22` num texto de 16px derrubou o lote: `lineHeight: Too big: expected number to be <=10`. O guia só diz `lineHeight (n \| "$token")`. A razão 1.1 foi aceita | Dizer no erro e no guia que a entrelinha é uma razão sem unidade, com teto 10 | P2 |
| 154 | `place: "none"` para cravar a foto do herói e um chip importado | `import_image` `{parentId:"desk-hero", place:"none", x:720, y:48}` e `import_html` `{parentId:"desk-hero", place:"none", x:48, y:36, html:"<div style=\"display:flex\">…</div>"}` entraram na coluna. A foto ficou sob o parágrafo e o chip sob a foto. O export usa `position:relative` nos dois | `place: "none"` com x/y deveria gravar `layoutPositioning: "absolute"` dentro de um frame com layout | P1 |
| 155 | Ver o próprio workspace no canvas sem tomar o arquivo do mantenedor | Abrir `http://127.0.0.1:4777/w/3o3plhdq15` fez POST em `/api/workspaces/3o3plhdq15/open`. `list_workspaces` passou a mostrar esse workspace `active: true` (estava false). A página ficou em "Abrindo workspace…" e não pintou os 90 nós. Restaurei `cmio9n368k` com o mesmo POST | `/w/<id>` deveria mostrar o workspace sem `OpenWorkspace`, e o shell deveria sair do estado de carregamento | P0 |
| 156 | Padding de dois números, e um erro que diga isso | `layout.padding: [24, 28]` derrubou o lote com `layout.padding: Invalid input`. O guia já diz que dois valores não servem | O erro deveria dizer um número ou `[top, right, bottom, left]` | P2 |
| 157 | HTML exportado com a altura do frame | `export_code` `{rootId:"desk", format:"html"}` grava `body{…;width:1280px;height:1px}`. O screenshot do frame é 1280×1492. Aberto no Chromium a 1280 e o export mobile a 390: nada é cortado, porque o overflow continua visível | Dimensionar o body pela caixa do frame | P2 |

- `render_screenshot` de `desk` é 1280×1492, de `mob` é 390×1682, e `compare` com o PNG do wireframe devolve a imagem lado a lado. Os runs (negrito, itálico, link) e os `href` do rodapé sobreviveram ao export.
- Padding de dois valores é recusado como o guia diz; o achado é só o texto do erro.
- O frame mobile tem as mesmas seções empilhadas, sem uma segunda cópia da foto do herói.

## 2026-11-24: Feira, ponta a ponta (PAP-B-099)

Tarefa: desenhar um aplicativo fictício de feira, Feira, com marca, tokens, componentes, fluxo, telas de celular e de mesa, apontamentos, exportação e uma página de entrega. Workspace próprio `Estabilização · Ponta a ponta (cursor-4)` (`alfobm5s83`). Nenhum código de produto foi alterado. `lint_design` no documento inteiro: 0 erros, 0 avisos, 0 infos. PNGs em `docs/en-US/assets/boards/PAP-B-099/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 153 | Caixas das telas que não estão na primeira página | `get_bounds` `{workspaceId:"alfobm5s83", ids:["fe-screen-catalog","fe-screen-onboard","fe-screen-detail","fe-screen-cart"]}` sem `rootId` devolveu só nós da primeira página e omitiu os ids das telas, sem erro. As cópias escuras foram parar em y=80 e cobriram as telas claras. `rootId:"fe-page-screens"` devolveu as caixas | Devolver todo id pedido, ou um erro para os que foram omitidos. Não responder com um mapa parcial | P1 |
| 154 | Uma cópia do quadro de tokens à direita, no modo escuro | `duplicate_nodes` `{ids:["fe-token-light"], place:"right", props:{mode:"dark"}, workspaceId:"alfobm5s83"}` pôs a cópia (`3408ri0b0i`) em x=0 y=0, em cima da origem em 48,48. A caixa de conteúdo da página no outline era 0×0, então "right" não tinha âncora | `place:"right"` deveria usar as caixas da origem, não a caixa de conteúdo da página | P2 |
| 155 | Um botão cujo rótulo e a camada de pressionado nascem ligados no mesmo create do mestre | `create_nodes` de um frame cujo filho tem `bind:{visible:"pressed"}` (ou `bind:{text:"label"}`), antes de `create_component`, derrubou o lote inteiro: `op[0]: "fe-btn-press" has a bind outside a component`. O bind teve de ser um `update_nodes` depois de `create_component` | Aceitar bind num nó que vira componente na mesma transação, ou dizer qual filho e qual prop no erro | P2 |
| 156 | Uma fileira de amostras com quebra de linha crescer em altura | Uma fileira com `layout.wrap:true` que não cabe os filhos (11 amostras de 88px, vão 12, numa fileira mais estreita) exporta `flex-wrap`, mas `get_bounds` mantém a altura de uma linha e `lint_design` acusa `layout-overflow`. Alargar o frame para uma linha limpou o lint | O motor de layout deveria honrar `wrap` do mesmo jeito que o CSS exportado | P2 |
| 157 | Um PNG de uma tela cujo preenchimento transparente é um token de cor | `color.clear` era `#00000000`. `export_image` `{rootId:"fe-screen-catalog", format:"png", workspaceId:"alfobm5s83"}` falhou: `svg rasterize: color string 00000000 is not length 3 or 6 as required by SVG specification`. O valor nomeado `transparent` exportou. Os tokens de sombra `#1a21142e` e `#00000080` não falharam nessa exportação seguinte | Aceitar `#RRGGBBAA`, e emitir `transparent` (ou uma cor de 6 dígitos) para alfa zero no SVG que o rasterizador lê | P2 |
| 158 | O canvas de `/w/alfobm5s83` na primeira navegação | `POST /api/workspaces/alfobm5s83/open` respondeu 200 em cerca de 7ms, e a aba ficou em "Abrindo workspace…" (o WebSocket já estava conectado). Uma segunda navegação para a mesma URL desenhou a Feira (páginas Marca, Entrega, Tokens, Componentes, Fluxo, Telas, v74). Uma navegação posterior mostrou de novo a tela de abertura e depois o editor do workspace que tinha ficado ativo | Depois de um open bem-sucedido, aplicar esse documento na aba que o pediu, mesmo se outro cliente abrir outro workspace durante a tela de abertura | P2 |
| 159 | O PNG de `export_image` igual ao `render_screenshot` do mesmo frame | Os dois de `fe-screen-catalog` têm 390×844. Na comparação de pixels, 38376 de 329160 (11,7%) diferem em mais de 12 num canal. A diferença está nos glifos, no traço das linhas e na borda do selo; o layout e as palavras são os mesmos. O HTML de `export_code` (`fe-screen-catalog`, `fe-screen-desk-cart`), aberto no Chromium, confere com o screenshot: cabeçalho, busca, quatro linhas, selo "3", e na cesta o selo Pix, as três linhas e o resumo. O fundo do body do HTML é `#ffffff`, e os preenchimentos transparentes saem como `#00000000` | Rasterizar texto e traços com o mesmo motor do `render_screenshot`, ou documentar que `export_image` é outro rasterizador | P2 |
| 160 | O primeiro `create_page` num workspace vazio também criar a Page 1 | `create_page` `{name:"Marca", id:"fe-page-brand", workspaceId:"alfobm5s83"}` devolveu `created: ["fe-page-brand"]` apenas. O texto da ferramenta diz que a primeira chamada também cria a Page 1 | Criar a Page 1 como está documentado, ou deixar de dizer que cria | P3 |
| 161 | Um arquivo SVG a partir de `export_image` | `export_image` `{format:"svg", rootId:"fe-screen-catalog", workspaceId:"alfobm5s83"}` é recusado: esperava `png`, `jpeg`, `webp`, `avif` ou `pdf`. O SVG veio de `export_code` `{format:"svg"}` | Aceitar `svg` em `export_image`, ou apontar o erro para `export_code` | P3 |
| 162 | Um resultado vazio para um nó que o undo acabou de remover | Depois do `undo` de um lote que criou `fe-prova`, `get_nodes` `{ids:["fe-prova"], workspaceId:"alfobm5s83"}` é um erro: `nodes do not exist: fe-prova`. O `redo` trouxe o nó de volta | Devolver os ids que existem e listar os que faltam, em vez de falhar a chamada inteira | P3 |

- Endereçou o board por `workspaceId` `alfobm5s83`. `open_workspace` não foi chamado. O navegador abriu em `/w/alfobm5s83` (esse open HTTP troca o canvas ativo) e depois voltou para `/w/cmio9n368k` (`Paprica · UI`).
- No canvas, depois da segunda carga: a árvore de camadas conferiu com o outline (caminhos do selo, SVG importado, paleta, escala de tipo). O botão de renderizador (`data-testid="renderer-toggle"`) foi de DOM para GPU (`aria-pressed`, um `<canvas>`). O zoom foi de 100% para 125%. Desfazer restaurou o rótulo de cabeçalho apagado `fe-dc-place` e habilitou Refazer; Refazer o removeu de novo. Três apontamentos nas telas foram assumidos, respondidos e resolvidos (`Revisão 3`).
- `layout.wrap` foi evitado alargando a biblioteca e os quadros de tokens. `color.clear` é o nome `transparent` nos dois modos para o `export_image` conseguir rodar.

## 2026-11-24: sete pranchas de referência, uma por página

Tarefa: recriar sete imagens de referência, uma por página, num workspace novo, e anotar o que a ferramenta não alcança. Workspace `Réplicas · cursor-4` (`a35c3kh2su`). Páginas: Anel, Docker, Criatura, Grade clara, Kweeks, Ave, Grade escura. Tudo endereçado por `workspaceId`. `open_workspace` não foi chamado.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 163 | Uma string CSS `linear-gradient()` em `fill` ser recusada ou pintada | O campo estruturado `gradient` (`{type:"linear", angle, stops:[{color, offset}]}`) pinta num path. `fill: "linear-gradient(90deg, #e4f57a, #9fd0ff, #b9a6ff)"` é aceito sem erro. Numa elipse e num rect pinta (`anel-disc`). Num path (`anel-path`, uma lente) o `render_screenshot` é uma forma preta | Recusar uma string de degradê CSS em `fill`, e apontar o erro para o campo `gradient` | P1 |
| 164 | O guia apontar `combine_paths` para um furo | O anel foi desenhado como uma elipse, uma elipse azul-marinho por cima e outra elipse embaixo. `combine_paths` já tem `subtract`, `union`, `intersect` e `exclude`, e aceita rect, elipse e path: subtract corta o furo, union junta o disco e o arco de baixo. A lista de ferramentas e o guia não levaram até lá | Citar `combine_paths` ao lado do desenho de path no guia do MCP, com subtract para um furo | P3 |
| 165 | O guia apontar `combine_paths` para uma marca feita de partes | A baleia ficou como um rect arredondado, uma elipse, um path de cauda e cinco caixas, com vão, e o olho como um ponto na cor da página. `combine_paths` `union` já junta rect, elipse e path, e `subtract` corta o olho. O guia não diz isso | O mesmo que 164: uma frase no guia para union e subtract | P3 |
| 166 | O `render_screenshot` de um path só de traço manter o fundo transparente | Um path só com traço renderiza sem preenchimento. `render_screenshot` `{rootId:"ave-sketch"}` (um path, não um frame nem uma página) volta com fundo preto opaco, e a asa parece uma forma preta sólida. `ScreenshotMode` já põe `bg` em `transparent` quando a raiz não é uma página | Capturar essa raiz sobre fundo transparente, para um traço solto não ser lido como forma preenchida | P2 |
| 167 | Os textos do rodapé não caírem um sobre o outro | A primeira escrita pôs `Nov '26` e `All Rights Reserved` em caixas que se cruzavam. Não há largura antes da escrita. Um segundo `update_nodes` com `props.x` separou os dois | `get_bounds` do texto recém-criado na mesma chamada, ou hug que devolva a largura no resultado do create | P3 |
| 168 | Contornos a partir de um bitmap | A criatura, o grou e os vinte monogramas foram refeitos com elipses, rects e alguns paths. A rotação de elipse funciona (as pétalas da kweeks, depois de afastar cada caixa do centro). Não há traço de uma imagem colocada | Um image-trace que devolva paths, mesmo grosseiro, para este tipo de estudo | P2 |

## 2026-11-24: sistema de design e painel responsivo (PAP-B-100)

Tarefa: provar um sistema de design pequeno e um painel de análise em 1440 e 1024, claro e escuro, antes da v0.1.0. Workspace `Estabilização · Grande (cursor-3)` (`e0kui83c05`). Nenhum código de produto foi alterado. `open_workspace` não foi chamado. Tokens tipados (cor, comprimento, família, peso, tamanho, entrelinha, espaçamento de letra, comprimentos de sombra) com modo `dark`. Componentes com props e variantes: botão, selo, cartão de KPI, linha de tabela, item da barra lateral, cartão de gráfico. A seção de KPI é um componente cuja grade contém quatro instâncias de KPI. Os gráficos são instâncias do cartão com um slot `plot` (barras em retângulos, a linha em paths). `lint_design` na biblioteca e nos quatro frames: 0 erros, 3 avisos `layout-overflow`. `export_code` `{rootId:"dash-1440", format:"react", cssVariables:true}` tem 70 mil caracteres, com `var(--…)` e uma regra `[data-paprika-mode="dark"]`, sem `undefined` nem `NaN`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 169 | O painel de 1024 quebrar quatro cartões de 256px em duas fileiras | Igual ao #156, ainda aberto, agora numa tela real. `cmp-grid` tem `layout.wrap: true` e vão `$space.8`. `get_bounds` no frame `69wsod1xtg` (workspace `e0kui83c05`) dá a grade `178qrl3f3i-13io2650aqwsir` como 744×116.1 com as quatro instâncias de KPI em y=1223.4 (soma das larguras 1024). `render_screenshot` desse frame é 1024×1118 e mostra duas fileiras. O DOM do canvas (`[data-paprika-id]`) a 19% de zoom tem 25px de diferença em y entre o primeiro e o terceiro cartão. `export_code` grava `flexWrap: "wrap"`. `lint_design` acusa `layout-overflow` em `cmp-grid`, `178qrl3f3i-13io2650aqwsir` e `igulfg1rm3-00u2cvu0kr1qda`: `row children leave "KPI grid" (728×116.1) on width: Sessions, Conversion` | Fazer o `layout()` honrar `wrap` do mesmo jeito que o CSS do canvas, o screenshot e o `export_code` já fazem, para o `get_bounds` conferir com a imagem | P1 |
| 170 | Destacar uma instância de um componente que usa props | `detach_instance` `{ids:["detach-button"], workspaceId:"e0kui83c05"}` numa instância de `cmp-button` (props de texto, variante e booleano; os filhos têm `bind`) falhou: `op[0]: "detach-button-06xwdad1t6497l" has a bind outside a component`. `get_nodes` ainda mostrava `instanceOf: "cmp-button"`, então a transação voltou atrás. O esperado era as cópias virarem nós comuns e deixarem de seguir o componente | Ao destacar, remover o `bind` (os valores resolvidos já estão nas cópias) antes da checagem de "bind outside a component" | P1 |
| 171 | Um controle cravado à direita de um cabeçalho com largura fill continuar cravado quando a raiz cresce | Numa duplicata de `dash-1440` (`750telt3uy` em 4600,40, altura numérica 977), `pin-root` (absoluto, constraints right/bottom) andou +200 em x e +120 em y quando o frame passou a 1640×1097. `pin-header`, absoluto na cópia do cabeçalho `tnm6varz0h` cuja largura gravada é `"fill"` e cujas constraints são right/center, ficou em x=6020. A largura calculada do cabeçalho foi de 1440 para 1640. `undo` devolveu `pin-root` a (6012, 989); `redo` aplicou o redimensionamento de novo | Rodar as constraints de novo para filhos absolutos quando a caixa calculada de um ancestral fill muda porque um ancestral numérico foi redimensionado | P1 |
| 172 | `place: "below"` e `place: "right"` ficarem ao lado do frame duplicado | `duplicate_nodes` `{ids:["dash-1440"], place:"below", workspaceId:"e0kui83c05"}` pôs `69wsod1xtg` em (0, 1760). A origem está em (1320, 40) e termina em y=1017; (0, 1760) é a esquerda da união de conteúdo da página e o fundo da biblioteca (1680) mais 80. `place:"right"` nesse frame de 1024, que estava em (0, 1760), pôs `66yfqdahhh` em (4360, 0), a borda direita da união no topo da união. A caixa de conteúdo era 5384×2737, não vazia (diferente do #154). Omitir `place` usa `{near, side:"right"}`, que acompanha a origem | Fazer as formas em string seguirem a origem como `{near, side}` faz, ou dizer na descrição de `duplicate_nodes` que `"right"` e `"below"` são âncoras da união da página | P2 |
| 173 | Destacar tokens numa instância de componente, e uma frase que diga isso | `apply_ops` `{ops:[{op:"detach_tokens", ids:["detach-badge"]}], workspaceId:"e0kui83c05"}` falhou: `layout of "detach-badge" come from the component "cmp-badge"; edit the component, change scale or detach it`. A mesma op numa cópia gerada falhou com a regra de override de cópia. Uma duplicata simples de um frame que usa `$color.surface`, `$radius.md` e `$space.4` destacou para `#ffffff`, raio 10 e vão 8; a origem manteve as refs `$`, e o fill de `dash-1440` continuou `$color.bg`. Uma cópia com `mode:"dark"` destacou para fill `#18222d` e texto `#e8eef6` | Pular campos derivados numa instância e dizer isso, com "comes" e não "come". Junto com o #170, uma instância com variante não pode ser destacada e depois ter os tokens gravados | P2 |
| 174 | Ligar props no mesmo `create_nodes` do componente | Igual ao #155, ainda aberto. A árvore do botão falhou com `op[1]: "btn-primary" has a bind outside a component`. `create_component` e depois `update_nodes` `{bind}` funcionou | Aceitar o bind quando a flag de componente é gravada na mesma transação | P2 |
| 175 | Um token de comprimento como largura de frame | `create_nodes` `{nodes:[{type:"rect", width:"$space.8", height:8, fill:"$color.brand"}], workspaceId:"e0kui83c05"}` derrubou o lote: `invalid node: width: Invalid input`. Vão, padding, raio e sombra aceitam o mesmo token | Dizer que a largura tem de ser um número, `"hug"` ou `"fill"` | P3 |

- Endereçou o board por `workspaceId` `e0kui83c05`. O navegador abriu em `/w/e0kui83c05` (essa rota troca o workspace ativo) e depois voltou para `/w/a35c3kh2su` (`Réplicas · cursor-4`). `list_workspaces` mostrou `a35c3kh2su` ativo de novo. `Northstar` e `dash-1440` não estavam nessa aba.
- No canvas: a árvore de camadas listou o sistema de design e os quatro painéis. O botão de renderizador foi de DOM para CPU (`aria-pressed`, `data-wasm-active=1`). O zoom foi de 19% para 23% e Enquadrar voltou a 19%. O recarregar manteve Northstar e o renderizador CPU. Desfazer restaurou o texto de prova "Source" (3 ocorrências) e Refazer o removeu.
- O modo do frame funciona: `Dashboard 1440 dark` e `Dashboard 1024 dark` pintam os tokens escuros. Constraints na raiz e `detach_tokens` num frame comum funcionam, inclusive a resolução no modo escuro. Os quatro PNGs de `render_screenshot` são 1440×984, 1440×984, 1024×1118 e 1024×1118.

## 2026-11-25: conceitos de marca (quatro direções, um board cada)

Tarefa: desenhar 3–4 direções de marca (símbolo, letreiro, paleta, padrão) a partir de seis referências do usuário, num workspace novo, sem trocar o ativo. Script: `desenhar-conceitos.mjs` (MCP por HTTP, sem dependências), rodado primeiro num `paprika serve` na nuvem e depois, sem mudanças, no Paprika em Docker do usuário (workspace `Marca · conceitos (nov/2026)`, `covcq6swn3`; ativo `cmio9n368k` antes e depois). Toda chamada levou `workspaceId`; `open_workspace` não foi chamado. Símbolos são grupos de `path` com o mesmo `viewBox` [0,0,100,100]; o letreiro é um path com traço e `strokeCap: "round"`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 176 | Girar um grupo (símbolo feito de vários paths) | `create_nodes` com `{type:"group", rotation: 8, …}` derrubou o lote: `op[0]: unknown fields for group: rotation`. Contorno: a mesma `rotation` em cada path filho (mesma caixa, giram juntos) | Aceitar `rotation` em group (girar os filhos em torno do centro) ou citar o contorno no erro | P2 |
| 177 | Ler o resultado de `create_nodes` em `content` | `content` traz dois blocos de texto: o JSON e uma linha legível por raiz. Juntar com `\n` e fazer `JSON.parse` falha; o script leu `roots[0].id` como `undefined` e fez lint do workspace inteiro quatro vezes. `structuredContent` tem o objeto limpo | Dizer no guia que `structuredContent` é o resultado para máquina (ou separar a linha legível) | P3 |
| 178 | `lint_design` responder num workspace grande | Primeira rodada: 4 boards, 4.177 nós (padrões com 30+ paths por peça). `lint_design` `{workspaceId}` sem `rootId` não respondeu em 300 s (timeout de cabeçalho do cliente). Por board com `rootId`, `groups: true`, `minSeverity: "warning"` em 2.456 nós: os quatro em menos de 1 s | Limitar o custo (índice geométrico no `fully-hidden`) ou paginar; no mínimo documentar que `rootId` é o caminho rápido | P1 |
| 179 | `fully-hidden` olhar a tinta, não a caixa | Cada camada do símbolo é um path com a caixa inteira do `viewBox` 100×100. `lint_design` deu 361 (A), 854 (B), 81 (C) e 402 (D) avisos `fully hidden behind opaque "símbolo · 5"`. Os screenshots mostram todas as camadas visíveis | Feito (2026-11-25): só nós que preenchem a caixa cobrem (`frame`, `rect`, `image`, `shape` rect/note); `path`, `ellipse` e as outras formas não escondem mais um irmão que divide a mesma caixa | — |
| 180 | `overflow` ficar quieto em sangria proposital num frame que recorta | O frame do padrão tem `clip: true`; peças cruzando a borda são o objetivo. 44/29/9/22 avisos `goes outside "Padrão" (1312×336) and will be clipped` | Rebaixar para `info` (ou calar) quando o pai recorta, ou respeitar `lintIgnore` do frame nos filhos | P3 |
| 181 | `export_image` tão rápido quanto `render_screenshot` | Mesmo board, mesmo servidor: `render_screenshot` 184 ms (C) e 928 ms (A, 1ª chamada); `export_image` `format:"png"` 6,1 s (C) e 23,3 s (A). Na rodada de 4.177 nós, `export_image` do board A não respondeu em 300 s. Os screenshots passaram para `render_screenshot` | Perfilar o rasterizador Go com muitos paths pequenos com `viewBox`; dizer na descrição qual usar para prévia | P2 |
| 182 | Rodar de novo um script de desenho sem deixar gêmeos vazios | Duas rodadas que falharam depois de `create_workspace` deixaram dois `Marca · conceitos (nov/2026)` (um vazio). `create_page` tem `ensure: true`; `create_workspace` não | `ensure: true` em `create_workspace` (devolve o existente pelo nome) | P3 |

- Funcionou: `place: "none"` com x/y exatos em quatro boards de 1440×960; `strokeCap`/`strokeJoin` em paths com traço; `viewBox` escalando a espessura do traço junto do desenho; `render_screenshot` `scale: 2` (2880×1920) nos dois servidores; o workspace ativo nunca mudou.

## 2026-11-24: redesenhar seis logos de referência e pontuar (rodada de réplicas do mantenedor, workspace "Veredito · Claude")

Tarefa: redesenhar seis imagens de referência (um anel em degradê, uma explosão laranja, uma baleia com wordmark, um grou, uma grade de 12 marcas em degradê e uma grade de 20 monogramas) pelo MCP, parte à mão e parte por um script Python chamando `/mcp` por HTTP, e depois pontuar cada réplica contra a referência. Os achados viraram a seção T do backlog (PAP-A-005..021).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 183 | Um número para "quão perto está a réplica" | Medido à mão: igualdade de pixels crus deu 88–97 % para todas (o fundo domina), enquanto o IoU das formas desenhadas deu 41–74 % (anel 74 %, explosão 63 %, baleia 43 %, grou 41 %). A baleia parecia a mais fiel no olho e deu 43 % | Feito (2026-11-25, PAP-A-015, #198): `compare_reference` mede IoU da forma, regiões que faltam/sobram, cobertura por nó e desalinhamento global | — |
| 184 | Cantos arredondados em pétalas poligonais | Escrevi um helper em Python que arredonda os cantos com curvas quadráticas antes de cada `create_nodes` | Feito (2026-11-25, PAP-A-017, #194): `round_path_corners`, `create_shape_path` | — |
| 185 | Degradê num path | `fill: "linear-gradient(...)"` era aceito e pintava preto; o campo estruturado `gradient` funcionava, mas o guia não falava dele | Feito (2026-11-25, PAP-A-007, #191; linha no guia nesta mudança) | — |
| 186 | Furo numa forma com degradê | `combine_paths` subtract funcionava, mas era uma chamada por par e perdia o degradê a cada vez (7 chamadas para um anel) | Feito (2026-11-25, PAP-A-018, #192): cadeia `operations` e `style` | — |
| 187 | Contornos orgânicos (asa do grou, monogramas) | Cada pena escrita em coordenadas; nada para começar dos contornos da própria referência | Feito (2026-11-25, PAP-A-016, #197 e PAP-A-014, #195): `trace_image`, `analyze_image` | — |
| 188 | A mesma imagem no canvas e no screenshot | A prancha da baleia ficou vazia no modo GPU do mantenedor e completa em DOM/CPU; "estaleiro" com `fontFamily: "Inter"` saiu serifado no canvas | Fontes feitas (PAP-A-011, #190); GPU: endurecimento no #193, causa não reproduzida | P1 |
| 189 | Abrir o link de um workspace sem mudar todo mundo | Abrir `/w/<id>` para conferir o desenho tornou esse workspace o ativo do servidor | Feito (2026-11-24, PAP-A-005, #185) | — |

- Funcionou: cada prancha levou uma ou duas chamadas `create_nodes` de um script falando com `/mcp` por HTTP (initialize, `notifications/initialized`, `tools/call`), sem erro nem travamento; `combine_paths` union/subtract/intersect em rect, elipse e path; o `gradient` estruturado com paradas com alfa em paths.
- Mais simples para o próximo agente: comece por `analyze_image` ou `trace_image`, desenhe a estrutura, rode `fit_to_reference` e depois `compare_reference` até `pass`.

## 2026-11-25: as mesmas seis referências de novo, com as ferramentas novas (workspace "Veredito 2 · Claude (ferramentas)")

Tarefa: refazer as seis réplicas da seção anterior com `analyze_image` → `trace_image` num frame pintado com o fundo detectado → `compare_reference`, num script só, cerca de 0,4 s por prancha. IoU da forma pelo `compare_reference`, primeira rodada (à mão) → esta rodada: anel 0,77 → 0,92, explosão 0,63 → 0,97, baleia 0,42 → 0,96, grou 0,31 → 0,85, grade de 12 em degradê 0,52 → 0,74, grade de 20 monogramas 0,41 → 0,87.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 190 | Degradês vetorizados como degradês | `trace_image` quantiza uma rampa suave em faixas chapadas: o anel virou 19 manchas lisas, os monogramas em degradê saíram listrados e perderam as pontas escuras (IoU 0,65; 0,74 com `maxColors: 16`, 165 paths) | Detectar uma mancha cuja cor varia suavemente e emitir um path com `gradient` (linear/radial ajustado aos pixels) em vez de um path por faixa | P1 |
| 191 | Formas vetorizadas que se encostam | Paths vizinhos do anel deixam frestas finas onde o fundo aparece (bordas com anti-aliasing dos dois lados) | Sobrepor as bordas compartilhadas em meio pixel, ou vetorizar manchas encostadas de uma mesma silhueta como um path só, com as faixas como degradê (#190) | P2 |
| 192 | Detalhes pequenos preservados | Com o `minArea` padrão, as caixinhas da baleia (quadrados de 13 px) sumiram como ruído; `minArea: 0.00005` manteve e o IoU foi de 0,92 → 0,96 | Manter manchas pequenas e compactas com contraste forte mesmo abaixo do `minArea`, ou baixar o padrão | P2 |
| 193 | Painéis de foto ou croqui | A referência do grou tem um croqui a lápis em papel; virou ruído bege/cinza | Esperado; `colors` ou `region` já limitam. Vale uma frase no guia | P3 |

- Funcionou: `compare_reference` deu às pranchas antigas notas perto das medidas à mão (anel 0,77, baleia 0,42); o fundo do `analyze_image` e o posicionamento do `trace_image` acertaram cada prancha de primeira; nenhum erro, nenhum travamento, cada prancha num passo de undo.

## 2026-11-25: 20 referências do Dribbble vetorizadas e pontuadas (workspace "Estudo Dribbble · Claude (20 referências)")

Tarefa: 20 shots públicos do Dribbble (11 logos e folhas de marcas, 6 ícones de app, um board de branding, uma ilustração, um hero de site) passados por `analyze_image` → frame com o fundo detectado → `trace_image` (padrão, depois `maxColors: 12, minArea: 0.00005`, mantendo o melhor) → `compare_reference`. Menos de 0,5 s por imagem de ponta a ponta. IoU da forma: média 0,87, mediana 0,94; 13 de 20 com ≥ 0,90 (marcas e ícones chapados 0,98–0,995), 4 abaixo de 0,80. As imagens de referência não vão para o repositório.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 194 | Uma nota que valha em fundo com degradê | O wordmark "ranker" sobre um degradê laranja suave ficou bom no olho, mas deu IoU 0,26 (sobra 0,69): tinta é "difere da cor da borda", então boa parte do fundo em degradê contou como tinta dos dois lados | Modelar o fundo (estimativa por pixel, por exemplo um ajuste de baixa frequência dos pixels ligados à borda) antes das máscaras de tinta; avisar quando a borda não é uniforme | P1 |
| 195 | Folhas com muitas marcas | Folhas de marcas (40–140 manchas) bateram no `maxPaths`: marcas inteiras e todos os wordmarks sumiram (IoU 0,58–0,68); veio `truncated: true`, mas as descartadas são as pequenas, que são o texto | Subir ou tirar o limite padrão com um orçamento por chamada, descartar por importância visual e não por área, e dizer quais ids caíram | P1 |
| 196 | Texto pequeno | Wordmarks e textos de UI abaixo de ~14 px viraram manchas que parecem glifos quebrados ("Ma imze Your Socia") | Detectar linhas de manchas pequenas com cara de texto e mantê-las como um grupo, ou passar para `import_html`/texto com uma dica `text` | P2 |
| 197 | Degradês e fotos | Ícones com degradê suave saíram em faixas (igual ao #190); uma foto virou uma silhueta posterizada | Igual ao #190 para degradês; para regiões de foto, oferecer `asImage: true` para colocar a região como imagem em vez de vetorizar | P2 |
| 198 | `pathCount` vs `maxPaths` | `pathCount` deu 96–660 com `maxPaths` padrão 60 e `truncated` true; não fica claro quantos nós foram criados | Informar `created` e `dropped` separados | P3 |

- Funcionou: todas as chamadas deram certo, sem travar; logos e ícones chapados (fitness, B, rinoceronte, ícone de tarefas, Acquit) com IoU 0,98–0,995 em 2–12 paths; ilustração (0,94) e board de branding (0,94) servem como ponto de partida.

## 2026-11-25: as mesmas 20 referências com um mix de ferramentas (workspace "Estudo Dribbble · mix de ferramentas v4 (Claude)")

Tarefa: os mesmos 20 shots do Dribbble, mas escolhendo a ferramenta por região em vez de vetorizar tudo: regiões de foto colocadas como imagem (`import_image` de um recorte local), formas que o `analyze_image` encaixa como círculo, elipse, retângulo ou polígono com IoU ≥ 0,93 criadas como primitivas, e o resto vindo do `trace_image` (`dryRun`, depois `create_nodes`). IoU médio 0,907 (só trace: 0,871), mediana 0,964. 36 primitivas, 1498 paths vetorizados, 14 imagens. As fotos agora parecem fotos (o olho atrás dos óculos, a pulseira do relógio, o cartaz) em vez de manchas posterizadas, e a folha de 140 ícones foi de 0,68 para 0,91.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 199 | Saber qual ferramenta serve para cada região | Nada no Paprika diz "esta região é foto, esta é degradê, esta é forma chapada, esta é texto". O agente teve que escrever o próprio classificador em Python (granulação por bloco: fração de pixels que diferem de um blur de 1,2 px; força de borda e número de cores sozinhos confundiam degradês e folhas de ícones com foto) | `analyze_image` devolver `regions: [{kind: photo|gradient|flat|text, box, suggest: import_image|gradient|primitive|trace_image|text}]` para o agente misturar ferramentas sem chutar | P1 |
| 200 | Colocar um recorte da referência como imagem | `import_image` aceita o arquivo inteiro; o agente recortou localmente e mandou um data URL | `import_image {src, crop: {x, y, width, height}}` (em unidades da origem ou do frame) | P2 |
| 201 | Vetorizar só algumas manchas | Para misturar, o agente rodou `trace_image` com `dryRun`, casou paths com as manchas do `analyze_image` por cor e sobreposição de caixa, e criou o subconjunto ele mesmo | `trace_image {blobIds}` (ids do `analyze_image`) e `exclude: [caixas]` para pular regiões de foto | P2 |
| 202 | Primitivas onde elas servem | Só 36 de ~1500 formas encaixaram numa primitiva com IoU ≥ 0,93 em arte real (bordas com anti-aliasing, cantos com raios diferentes); um path vetorizado da mesma forma pontua igual, então o IoU sozinho nunca premia o nó mais simples | Pôr `nodeCount` e uma dica de "editabilidade" no `compare_reference`, e encaixar retângulos com raio por canto e polígonos arredondados antes de cair no freeform | P2 |
| 203 | Orientação para não usar uma ferramenta para tudo | O guia lista cada ferramenta isolada; nada diz quando preferir primitiva a path, imagem a trace, ou degradê a faixas | Uma tabela de decisão no guia: geométrico chapado → primitivas (`create_shape_path`, rect, elipse); orgânico chapado → `trace_image`; rampa suave → `gradient`; foto → `import_image`/`place_reference`; texto → nós de texto | P1 |

- Continuam abertos dos estudos anteriores: fundo em degradê quebra a nota (#194, o "ranker" segue em 0,26), degradês vetorizados em faixas (#190), limite de 200 em `maxPaths` nas folhas de marcas (#195).

## 2026-11-25: capa do workspace "Interface · marca" (workspace `m1nbvc1i13`)

Tarefa: workspace novo, página "Capa", capa escura 1600×900 e uma clara embaixo com o símbolo e o wordmark Trio Pixel, definida como capa do workspace, e um apontamento no wordmark aplicado e resolvido. Tudo pelo MCP com `workspaceId`; o workspace ativo não mudou. O ruído de `fully-hidden` no símbolo em camadas (14 avisos) é o #179, corrigido nesta mudança.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 204 | Saber quem desfez o que um agente gravou | 6 s depois de o script gravar a capa, um undo no histórico compartilhado a removeu (provavelmente Ctrl+Z no canvas). `get_history` só mostra a pilha de undo, então a criação sumida (agora no redo) e o próprio undo ficaram invisíveis pelo MCP; foi preciso ler o SQLite | Feito (2026-11-25, PR #226): `get_history` devolve a pilha de redo e uma entrada por undo/redo com autor e hora; `Store.step` grava o autor | — |
| 205 | Ctrl+Z humano não apagar trabalho de agente sem aviso | O undo do canvas desfaz o histórico compartilhado, de qualquer autor | Undo por autor no canvas, ou um aviso "Desfeito: <rótulo> (agente)" com Refazer | P2 |
| 206 | Achar um frame pelo nome para substituir numa nova execução | `find_nodes` responde linhas de texto, não JSON; o script não achou nada e desenhou uma capa duplicada | Feito (2026-11-25, PR #229): `structuredContent` em `find_nodes` (`{nodes: [{id, type, name, x, y, width, height}]}`) | — |
| 207 | Casar um nome exato | `find_nodes {name}` casa por substring; o nome da capa escura é prefixo do da clara | Feito (2026-11-25, PR #229): `find_nodes {name, exact: true}` | — |
| 208 | Medir contraste, inclusive fora de texto | `lint_design` só aponta falhas, sem a razão, e só em texto: a borda de um marcador com 1,21:1 passou sem aviso | `lint_design {report: "contrast"}` com a razão de cada par, e uma regra `non-text-contrast` (WCAG 1.4.11, 3:1) | Feito (2026-11-29, PAP-A-041) |
| 209 | Dar nome à primeira página de um workspace novo | `create_workspace` cria um documento sem página, então não havia "página 1" para renomear | Feito (2026-11-25, PR #229): a descrição de `create_workspace` diz que um workspace novo não tem página e como criar a primeira | — |
| 210 | `groups` no `lint_design` | A descrição dá a entender que `groups` é argumento; passar dá `unknown argument "groups"` | Feito (2026-11-25, PR #229): a descrição agora diz que o resultado traz `groups` | — |
| 211 | Prever o corte do card do overview | O card tem cerca de 2:1 e corta ao centro uma capa 16:9; o rodapé some | Documentar a proporção em `set_workspace_cover`, ou `fit: "contain"` | P3 |
| 212 | Reapontar um apontamento depois de o nó ser substituído | O script recria o frame, então o pino aponta para um nó apagado (`nodeMissing: true`) | Feito (2026-11-25, PR #227): `update_pin` e `resolve_pin` aceitam `nodeId` para mover o pino para o substituto | — |
| 213 | Screenshot do editor ajustado à tela | `render_screenshot` renderiza nós, não o editor; foi preciso Playwright com Shift+1, e a barra de ferramentas cobre o rótulo do frame de cima | `render_screenshot {page, fit: true, chrome: true}`, e margem do ajuste abaixo da barra flutuante. Feito (2026-11-25, PRs #233 + #234): só a opção de renderer; `fit` e `chrome` continuam em aberto | P3 |

- Funcionou bem: um `create_nodes` montou cada capa de 35 nós; `set_workspace_cover`, `export_image {scale: 2}`, `list_pins`, `claim_pin` e `resolve_pin` funcionaram de primeira.

## 2026-11-25: guia da marca, páginas 2–9 (workspace "Interface · marca")

Tarefa: 8 páginas do guia da marca, cada uma com um frame escuro e um claro de 1600×900, desenhadas por um script que pode ser rodado de novo (`create_page {ensure}` e troca pelo nome exato do frame). 16 frames, sem undo.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 214 | Escalar o traço de um path junto com o viewBox, sabendo disso | Num path com `viewBox` a largura do traço é em unidades do viewBox; o agente passou px e desenhou o quadro de seleção cerca de 4× grosso demais e o wordmark fino demais. Nada no guia nem no resultado diz qual é | Feito (2026-11-25, PR #229): o guia e a descrição de `create_nodes` dizem que a largura do traço é em unidades do viewBox. Uma opção `strokeScaling` continua em aberto | — |
| 215 | Esticar um path sem manter a proporção (exemplo de "não estique") | Um path com `viewBox` 100×110 numa caixa 184×99 mantém a proporção (meet); foi preciso reescrever as coordenadas de `d` à mão | `preserveAspectRatio: "none"` em paths (como no SVG), ou `scale_path {sx, sy}` | P3 |
| 216 | Lint de contraste para texto sobre um chip desenhado como retângulo irmão | `contrast` olha só o preenchimento dos ancestrais, então um rótulo sobre um retângulo irmão é medido contra o painel de trás; todo chip, botão e selo teve de ser um frame com o texto dentro | Documentar na mensagem da regra ("fundo = preenchimento dos ancestrais; irmãos por baixo são ignorados"), ou considerar irmãos pintados que contêm o texto por inteiro | Feito (2026-11-29, PAP-A-042) |
| 217 | Texto `width: "fill"` num frame de coluna `height: "hug"` ou numa linha de altura fixa | O hug do frame mediu o texto com 1 linha, o texto mediu 2, então o `lint_design` deu um `layout-overflow` falso (também em cinco textos de componentes); larguras numéricas resolveram | Feito (2026-11-25, PR #228): o hug mede o texto `fill` na largura interna resolvida | — |
| 218 | Mostrar pares que falham de propósito (tabela de contraste) | `lintIgnore: ["contrast"]` em cada amostra que falha funcionou e manteve o resto checado, mas o resultado do lint nunca sugere isso | Mencionar `lintIgnore` por regra no resultado do `lint_design` quando uma regra dispara | P3 |
| 219 | Folha de contato de todas as páginas | Nenhuma ferramenta junta vários frames numa imagem; foi feito com uma biblioteca de imagens a partir dos PNGs exportados | `export_image {rootIds: [...], layout: "grid", columns}` | P3 |

- Funcionou bem: `create_page {ensure: true}` deixou o script repetível; árvores aninhadas inteiras num `create_nodes` por frame; `export_image {scale: 2}` deu PNGs de 3200×1800; `runs` deu prefixos coloridos sem nós extras.

## 2026-11-25: guia da marca, página 10 "Padrão" (um padrão repetido)

Tarefa: um frame escuro e um claro com um tabuleiro do símbolo colorido e monocromático, unidos em um path por cor (cerca de 130 símbolos).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 220 | Desenhar um padrão repetido e saber os limites de `d` | O `d` monocromático unido tinha 17 760 segmentos e 276 439 caracteres, e o `create_nodes` recusou a chamada inteira (`<=200000 characters`, `more than 10000 segments`) só depois de o payload montado; o script agora divide cada cor em paths de ≤9000 segmentos / ≤180 000 caracteres | Feito nos limites (2026-11-25, PR #229): os dois limites estão no schema de `d` e no guia. Um preenchimento `pattern`/`repeat` (tile, passo, deslocamento) continua em aberto | P2 |

- Funcionou bem: uma execução só da folha refez o PNG de contato sem tocar no documento.

## 2026-11-25: apontamentos em "Cores" e "Componentes" (componentes com variantes)

Tarefa: dois apontamentos. Contraste do tema claro (coluna "para texto", tons -ink, bordas a 3:1) e 8 controles que faltavam, montados como 11 componentes com props, variantes e instâncias.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 221 | Mostrar o estado padrão de um componente no canvas | Um nó com `bind.variant` só é filtrado nas instâncias: o componente principal desenha todas as variantes de uma vez (checkbox com 3 caixas, um grupo de campos por formato), o que também dispara `layout-overflow` na linha dele; cada principal foi escondido e trocado por uma instância com as props padrão | Feito (2026-11-25, PR #230): o componente principal aplica as variantes padrão | — |
| 222 | Uma instância destacada (outro preenchimento) | `fill` na raiz de uma instância em `create_nodes` sumia sem aviso na sincronização; funciona como `overrides: {[componentId]: {fill}}` | Feito (2026-11-25, PR #230): `fill` na raiz da instância vira esse override | — |
| 223 | Cobertura de glifos | `⋯` (U+22EF) numa legenda saiu como um quadrado no Inter; nada avisou | Regra `missing-glyph` no `lint_design` (a fonte não tem o ponto de código) | P3 |

- Funcionou bem: componente e instâncias num só `create_nodes` com ids explícitos; props, booleanos e variantes por `propValues`; `bind.visible` com prop booleana; filhos `layoutPositioning: "absolute"` para bordas de estado; `claim_pin`/`resolve_pin`.

## 2026-11-25: apontamentos em "Componentes" (stepper, atalhos, seletor de cor, importar e exportar)

Tarefa: 4 apontamentos assumidos e resolvidos (campo numérico com ícones de mais/menos, atalhos como teclas, seletor de cor com variante `formato`, trabalho do agente no canvas).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 224 | Um anel em volta da amostra atual, um botão "adicionar" tracejado numa linha | `outline` num retângulo ou frame filho de um layout de linha saiu só de um lado no PNG; o mesmo `outline` em nós posicionados de forma absoluta saiu inteiro | Feito (2026-11-25, PR #232): outline inteiro para filhos de layout no export e no screenshot | — |
| 225 | Um PNG 2x de um frame alto | `export_image {scale: 2}` num frame 1600×2460 devolveu 2664×4096 (escala ≈ 1,67) sem aviso | Feito (2026-11-25, PR #232): o resultado informa a escala usada e avisa quando o teto de 4096 se aplica | — |

- Funcionou bem: uma variante com cinco grupos ligados trocou sem problema; `bind.visible` num frame aninhado a partir de uma prop booleana; `overrides` com o id da raiz para uma linha destacada; 4 apontamentos assumidos e resolvidos em paralelo.

## 2026-11-25: apontamentos 8–12 e redesenho de todas as páginas (alinhamento, saída do lint)

Tarefa: o ícone do app estava 15 de 240 unidades fora do centro (o guia copiou o deslocamento do SVG), uma coluna do stepper estava desalinhada, e as páginas 3, 7 e 8 foram redesenhadas; depois todas as páginas foram redesenhadas com o símbolo centrado na caixa 100×100 e 20 frames foram checados no lint.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 226 | Um resultado curto do lint para muitos frames | `groups` veio dobrado como prometido, mas `issues` ainda listava os 276 achados de `fully-hidden` (372 em 20 frames, 49 KB, despejados num arquivo) mesmo com `minSeverity: "warning"` e `maxIds: 3` | Feito (2026-11-25, PR #229): `issues: false` e `ignoreRules` no `lint_design` | — |
| 227 | Um apontamento que se refere a outro anterior | "Aqui também está desalinhado" apontava para uma observação que não está na conversa do apontamento; seis apontamentos com o mesmo texto traziam só nó e região, então a causa teve de ser adivinhada comparando com outros lockups | Deixar um apontamento ligar a outro (`relatedPinId`), e guardar um render pequeno da região na criação (`snapshot`) | P3 |
| 228 | Manter um filho final no fim de uma linha quando um texto irmão é mais curto | "°" é mais estreito que "px", então o texto hug empurrou o stepper para a esquerda; resolvido com largura numérica. Não há "empurrar para o fim" no layout de linha | Feito (2026-11-25, PR #228): `layoutGrow` (flex-grow) num filho | — |
| 229 | Conferir que um símbolo vetorial está centrado no tile | `get_bounds` do grupo do símbolo devolve as caixas dos paths (o quadro do viewBox 100×100), não a tinta pintada; as folgas foram medidas no PNG a olho | `get_bounds {painted: true}`: limites da geometria pintada (fill + meio traço) | Feito (2026-11-29, PAP-A-047) |

- Funcionou bem: scripts repetíveis trocaram frames pelo nome exato sem tocar na outra variante; `claim_pin`/`resolve_pin`/`reply_pin` em 12 apontamentos.

## 2026-11-25: apontamentos 13–19 (componentes de importar e exportar, lockups abaixo de 32 px)

Tarefa: uma nova seção "Importar e exportar" com quatro componentes, e os lockups pequenos redesenhados sem a seleção ciano.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 230 | Mostrar um nó em três de quatro opções de variante | `bind.variant` aceita uma opção por prop (uma lista é recusada), então era um nó por opção ou nenhum bind | Feito (2026-11-25, PR #230): `bind: { variant: { estado: ["importando", "pronto"] } }` | — |

- Funcionou bem: componentes com instâncias referenciando ids fixos por tema; `runs` de texto com cores para uma prévia de código; o vão oficial do lockup (`LOCKUP_GAP`) importado pelo script do guia, então guia e SVG não divergem mais.

## 2026-11-25: auditoria do wordmark "paprika" (uma só fonte de geometria)

Tarefa: "os wordmarks regrediram". Os dois scripts remontavam o wordmark à mão e o viewBox diferia do oficial (876,2 × 236 em vez de 872,2 × 232), então todo quadro ficava 1,7 % menor; agora um helper pega tudo de `wordmark()`. Capas e cinco páginas redesenhadas, lint limpo.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 231 | Ler o SVG de um nó para comparar com o arquivo oficial | Pelo cliente MCP, `export_image {format: "svg"}` mostra só `{width, height, format}`; o SVG está no bloco de texto e foi preciso um cliente próprio | Pôr o SVG também em `structuredContent.svg` | P3 |
| 232 | Comparar pixel a pixel um nó com um SVG de referência na mesma altura | Nenhuma ferramenta faz isso: o SVG oficial foi rasterizado num navegador, o nó exportado com `export_image {scale}` e os dois comparados com uma biblioteca de imagens; `compare_reference` exige uma imagem de referência posta no canvas | `compare_reference {svg \| file, rootId, height}`: renderiza os dois no mesmo tamanho e devolve estatísticas de diferença e uma imagem de diff | Feito (2026-11-29, PAP-A-049) |
| 233 | Manter uma posição de meio pixel (`y: 12.5`) no raster | O SVG exportado mantém `translate(113 12.5)`, mas o PNG do mesmo grupo põe o wordmark cerca de 0,5 unidade mais baixo: o raster arredonda o filho para pixels inteiros antes de escalar | Feito (2026-11-25, PR #232): posição no valor escalado, sem arredondar antes da escala | — |
| 234 | Saber que dois quadros usam a mesma geometria da marca | Nada no documento diz que um path veio de `wordmark()`; a divergência só aparece lendo os scripts | O wordmark como componente (`create_component` e instâncias) no guia | P3 |

- Funcionou bem: troca de frames pelo nome exato com `--page N`; `set_workspace_cover` manteve a capa escura; `lint_design {minSeverity: "warning"}` em 12 raízes numa chamada devolveu resultado vazio.

## 2026-11-25: wordmarks "paprika" pequenos viram borrões no renderer WASM

Tarefa: screenshots do renderer GPU mostraram os wordmarks pequenos como borrões e os grandes certos; os nós estavam coerentes, `?renderer=dom` e `export_image` desenhavam certo e `?renderer=wasm` (backend `cpu`) não. Causa: `parse_paths` embute a escala viewBox→caixa nos pontos, mas `encode_gpu` e `cpu.rs` traçam com o `stroke.width` cru em px, enquanto DOM e SVG escalam o traço com o viewBox (repro: `d: "M0 50 H100"`, `viewBox [0, 0, 100, 100]`, caixa 20 × 20, traço 10 dá 2 px no DOM e 10 px no WASM). Os letreiros grandes só pareciam certos porque caem no DOM. Contorno no helper da marca: o `d` é escalado para px do nó, então a escala é 1 em todo renderer.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 235 | O mesmo traço em todo renderer quando a caixa do path é menor que o viewBox | O teste de paridade pixel a pixel nunca pegou isso porque seus paths têm caixa = viewBox | Feito (2026-11-25, PR #235): escalar `stroke_width` pela escala do path em `encode_gpu`, `cpu.rs` e no outset do traço do `displayList`; um caso de paridade com caixa ≠ viewBox, traços pequenos e outline, rodando em todo PR que toque o renderer | — |
| 236 | Saber qual renderer o agente enxerga ao conferir um quadro | `get_document_outline` diz `renderer: wasm`, mas `render_screenshot` e `export_image` sempre usam o caminho DOM/SVG, então o agente não vê um bug só do WASM | Feito (2026-11-25, PRs #233 + #234): `render_screenshot` com o renderer WASM | — |
| 237 | Ajustar um frame ao conteúdo sem auto-layout | `height: "hug"` num frame sem layout dá 0 px, então o script mede com `get_bounds` numa segunda passada e grava uma altura fixa que fica velha quando o conteúdo muda | Fazer o hug num frame sem layout envolver a caixa dos filhos, ou recusar com um erro que diga isso | P2 |
| 238 | Revelar nós ocultos sem mexer no layout | `show_all` revela componentes principais ocultos dentro de pilhas de auto-layout e empurra os irmãos, sem aviso; no guia da marca as legendas foram parar em cima do conteúdo | Avisar no resultado quando um nó revelado está num fluxo de auto-layout (ou oferecer `show_all {skipLayoutFlow}`); scripts de desenho mantêm os principais ocultos com `layoutPositioning: "absolute"` | P2 |
| 239 | Ver onde um nó oculto cairia | `get_bounds` devolve nós ocultos como `unplaced`, então não dá para ver a caixa deles antes de revelar | Devolver a caixa que o nó oculto ocuparia, marcada com `hidden: true` | P3 |

## 2026-11-25: desenho do site novo (landing page e docs) antes de mudar para o Astro

Tarefa: um agente desenhou a landing page nova (inglês e português, desktop e mobile) e seis mockups das docs (home e página de conteúdo, escuro e claro, desktop e mobile) com `apps/site/scripts/draw-landing.mjs` e `draw-docs.mjs`, primeiro num `paprika serve` novo num container na nuvem e depois num workspace novo do Paprika em Docker do mantenedor, sem trocar o ativo.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 240 | Reusar uma imagem (o lockup) em vários frames | Depois de `set_assets` e imagens com `src: "$lockup"`, reiniciar o servidor falhou com `documento … inválido no banco: inconsistent document: image "…" src "$lockup" does not match an asset (set_assets)` e o processo saiu. O store SQLite não tem tabela para os assets do documento, então eles somem no restart e um workspace derruba o servidor inteiro. Contorno: data URI no `src` | Persistir `assets` no store (com um teste que reinicia com assets); ao carregar, apontar o workspace inválido sem impedir os outros de subir | P0 |
| 241 | Screenshot com o navegador que o container já tem | Com `PAPRIKA_CHROMIUM` em `/opt/pw-browsers/chromium-1243/…`, o `render_screenshot` ainda recusou: "Chromium build 1243 is installed, but Playwright expects build 1255 … or set PAPRIKA_CHROMIUM", conselho que já tinha sido seguido. Contorno: symlink num caminho sem `chromium-NNNN` | Pular a checagem de revisão quando `PAPRIKA_CHROMIUM` está definido | P2 |
| 242 | Salvar o screenshot por caminho absoluto dentro do diretório de screenshots | `path "/tmp/screenshots/x.png" is outside the screenshot directory (/tmp/screenshots)`; só caminho relativo funciona | Aceitar caminhos absolutos que resolvem dentro do diretório | P3 |
| 243 | Confiar no aviso de sobreposição | `covered-by-overlay` acusou 106 filhos com `layoutPositioning: "absolute"` dentro de um frame com fill como cobertos por esse mesmo frame, o próprio pai | Nunca contar os ancestrais de um nó como algo que o cobre | P2 |
| 244 | Confiar no aviso de overflow | `layout-overflow` acusou cards com `height: "fill"` numa linha com `align: "stretch"`, e o render não mostra overflow | Medir com o mesmo passo de layout do render, ou baixar para info quando a linha estica | P3 |
| 245 | Screenshot de um frame mobile alto na largura real | Um frame de 390 × 4300 voltou com 332 × 4096 (e 321 × 4096 em português): o limite de 4096 px reduz a imagem sem avisar | Informar a escala aplicada no resultado, ou fatiar frames altos | P2 |
| 246 | Baixar o PNG em outra máquina | Sem `path`, o `render_screenshot` devolve uma URL relativa (`/api/screenshot/<hash>`); o agente precisa saber o host | Devolver URL absoluta (ou o PNG no `structuredContent`) | P3 |
| 247 | Definir a capa de um workspace que não está ativo | `set_workspace_cover` recusa `workspaceId` ("unknown argument … valid arguments: clear, id, image, rootId"); todas as outras ferramentas usam `workspaceId` | Aceitar `workspaceId` como apelido de `id` | P3 |
| 248 | Rodar a CLI dentro do container Docker | O binário fica em `/app/paprika`, fora do `PATH`, então `docker exec … paprika export` falha com "executable file not found in $PATH" | Pôr o binário no `PATH` da imagem (ou documentar `/app/paprika` no docker.md) | P3 |
| 249 | Ler a ajuda da CLI na língua principal das docs | `paprika --help` e os erros do servidor estão em português, enquanto as docs e o contrato MCP estão em inglês | Ajuda e erros da CLI em inglês, português quando o locale do usuário pedir | P3 |

## 2026-11-27: prancha "Links no texto" (proposta de regra de link, escuro e claro)

Tarefa: desenhar a proposta de link no texto (cor herdada + sublinhado) num workspace novo com `docs/en-US/design/draw-links.mjs`, dois frames de 1600 px, num `paprika serve` local novo (porta 5401).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 250 | Screenshot @2x de uma prancha alta | Um frame de 1600 × 2894 voltou com 2322 × 4096 (escala 1,41 em vez de 2) sem aviso da escala aplicada; o mesmo limite do #245 | Informar a escala aplicada no resultado, ou fatiar frames acima do limite | P2 |
| 251 | Medir a largura de um texto hug para dimensionar um sublinhado desenhado | `get_bounds` devolve `boxes.<id>` por id (não uma lista) e um texto de largura fixa devolve a caixa, não a tinta; o script pôs `width: "hug"` numa cópia e leu a caixa | Documentar o formato de `boxes` na descrição da ferramenta; `get_bounds {ink: true}` para texto | P3 |
| 252 | Saber o que o renderer faz com um run de texto com `href` | Nenhum texto diz: o run é pintado `#0000EE` e sublinhado pelo renderer, um `color` explícito no run vence e o sublinhado o acompanha. Descoberto desenhando uma sonda | Dizer no guia, com o deslocamento e a espessura do sublinhado que o renderer usa | P3 |
| 253 | Lint de contraste que depende do ancestral preenchido mais próximo | O `contrast` do `lint_design` estava certo (pegou texto claro que pus numa faixa branca) mas só dá ids; precisei de `get_nodes` por id para saber qual par foi medido | Pôr as duas cores e a razão em cada item (`fg`, `bg`, `ratio`) | P3 |
| 254 | Rodar de novo um script de desenho no mesmo workspace | `delete_nodes` de ids que podem não existir falha a chamada inteira, então o script trata o erro como `soft` | `delete_nodes {ignoreMissing: true}` | P3 |

- Funcionou bem: `create_nodes {place: "none"}` com coordenadas explícitas numa página, `create_workspace` e `create_page {ensure: true}` sem trocar o workspace ativo, `lint_design` limpo no fim, `render_screenshot` com o Chromium do container (sem `PAPRIKA_CHROMIUM` desta vez), `paprika export --doc <id>` de um workspace só.

## 2026-11-28: prancha "PAP-A-093 · Exportar" (diálogo de exportar com todos os formatos)

Tarefa: desenhar o diálogo de exportar com os seis formatos de imagem e os oito de código usando só componentes do guia da marca (página 07), com `docs/en-US/design/draw-export-formats.mjs`, numa cópia do export do guia importada com outro id num `paprika serve` novo num container na nuvem.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 255 | Screenshot de um componente do guia para lê-lo antes de usar | `render_screenshot` e `export_image` de `p7d-io-imagem` (280 × hug, dentro de um pai `fill` × 275) voltaram com 560 × 2 px, e o pai com 1 × 275, enquanto `get_bounds` dava 280 × 238 para o mesmo nó. Um nó aninhado com lado `fill` ou `hug` é diagramado sozinho, sem os ancestrais. Contorno: recorte por `region` do frame de topo, posicionado com `get_bounds` | Diagramar a raiz aninhada dentro dos ancestrais (a caixa que `get_bounds` informa), ou recusar com erro que mande recortar o frame de topo | P1 |
| 256 | Esticar um componente do guia na largura de um diálogo | A raiz da instância não aceita `width` (`override "width" … is not allowed (root: fill …)`), então todo componente do guia fica com 280 px e o diálogo foi desenhado com 320 para caber | Aceitar `width`, `height` e `layoutGrow` na raiz da instância (tamanho é posição, não conteúdo) | P2 |
| 257 | Um botão de fechar com X a partir do "Botão de ícone" do guia | O componente só desenha "mais" (…) e uma cópia de path não aceita override de `d`, então não dá para trocar o ícone na instância; o X foi desenhado à mão e marcado "novo" | Aceitar `d` (e `viewBox`) em cópias de path, ou dar um slot de ícone ao "Botão de ícone" no guia | P2 |
| 258 | Um recorte @2x de uma região pequena | `render_screenshot {scale: 2, region: 360 × 500}` devolveu 501 × 697 px (escala 1,39), muito abaixo do limite de 4096 px, sem aviso | Informar a escala aplicada no resultado e por que foi reduzida (#245, #250) | P2 |
| 259 | Ler o id do que uma ferramenta criou | `create_page` devolve `{page}`, `create_nodes` devolve `created` como lista de objetos, `create_instance` outro formato; cada um pede um tratamento no script | Um formato único para ids criados em todas as ferramentas (`created: string[]`) | P3 |

- Funcionou bem: `create_nodes` com `instanceOf`, `propValues` e `overrides` de partes (texto, `visible`) numa árvore só, então um diálogo inteiro de instâncias do guia é uma chamada; as props de variante (`formato`, `tipo`, `linguagem`) trocam os componentes do guia exatamente como o guia mostra; `lint_design` sem erros; `paprika import` do export do guia com outro id deixa o original intacto.

## 2026-11-28 · Prancha de página carregando do PAP-A-071 (sessão na nuvem)

Tarefa: desenhar o estado "página carregando" (linha da página e canvas, escuro e claro) com `docs/en-US/design/draw-page-loading.mjs` num `paprika serve` novo, em container da nuvem (porta 4799).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 260 | `render_screenshot` com o Chromium do container | Recusado: "Chromium build 1243 is installed, but Playwright expects build 1255", mesmo com `PAPRIKA_CHROMIUM` apontando o binário, porque a checagem lê a revisão do caminho. Um symlink num caminho sem a revisão resolveu | Com `PAPRIKA_CHROMIUM` definido, confiar nele e pular a checagem de revisão (ou virar aviso) | P2 |
| 261 | Desenhar o spinner do app | Não há primitiva de arco: desenhei como `path` com comando `A` de SVG e traço, funciona mas não é óbvio | Citar arcos nos exemplos de `path` do guia | P3 |

- Funcionou bem: o mesmo formato de script do `draw-links.mjs` (`create_workspace`, `create_page {ensure}`, um `create_nodes` por tema), `lint_design` limpo de primeira, `paprika export --doc`.

## 2026-11-29 · Prancha do painel atrasado do PAP-A-108 (sessão na nuvem)

Tarefa: desenhar o que o painel de propriedades faz quando um agente grava no nó selecionado logo antes do clique da pessoa (dois cenários, escuro e claro), com `docs/en-US/design/draw-stale-panel.mjs`, usando o Menu dropdown e o Campo numérico do guia, num `paprika serve` novo com o export do guia importado.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 262 | Um aviso (toast) com ação vindo do guia | O guia (página 07) não tem aviso nem botão de texto; o aviso foi desenhado à mão a partir do `StatusToast` do app e marcado "novo" | Levar ao guia um aviso (ícone de status, título, descrição, ação, fechar) e um botão secundário de texto | P2 |
| 263 | Confiar no `lint_design` numa coluna hug com texto que quebra | `layout-overflow` diz que a coluna de texto do aviso (altura hug) deixa o último filho de fora, mas o screenshot mostra que cabe: falso positivo numa altura `hug` com texto quebrado | Medir a altura hug depois da quebra do texto antes de acusar overflow | P2 |
| 264 | `render_screenshot` num `paprika serve` iniciado sem `PAPRIKA_CHROMIUM` | A primeira rodada falhou com a mensagem 1243/1255 (#260); definir `PAPRIKA_CHROMIUM` pede reiniciar o servidor, então a prancha foi desenhada duas vezes | Deixar o servidor em execução achar o navegador (ou avisar na partida que o screenshot está desligado e como ligar) | P3 |

- Funcionou bem: um `create_nodes` por tema com instâncias do guia e `propValues`; os screenshots bateram com o toast do app na primeira.

## 2026-11-29 · Prancha do seletor de contorno do PAP-A-069 (Paprika local por Remote Control)

Tarefa: desenhar o seletor de contorno do inspector do frame (seletor, linha do path, notas do inspector, escuro e claro) e levar os três componentes ao guia da marca, pelo MCP do Paprika local do mantenedor em Docker.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 265 | Manter o servidor local de pé enquanto desenha | O kernel matou o container (OOM) na primeira escrita com o `mem_limit: 1g` do `compose.yaml`: cerca de 977 MiB parado, 1,42 GiB no pico. Só rodou com um override local de 4g | Virou o PAP-A-118 (medir, corrigir o que cresce com o documento, um teste de orçamento de memória, um limite com folga) | P1 |
| 266 | `bind` de uma prop num componente criado na mesma chamada | Exige `component: true` e `componentProps` no próprio nó, e o erro não diz isso | Dizer no erro qual campo falta e onde ele vai | P2 |
| 267 | Calar uma regra do lint numa cópia de instância | `lintIgnore` não é aceito como override numa cópia de instância | Aceitar `lintIgnore` nos overrides de instância | P3 |
| 268 | Saber os ids das cópias feitas pelo `duplicate_nodes` | O `map` dele não traz as cópias das partes de instância | Listar também as cópias das partes no `map` | P2 |
| 269 | Confiar no tamanho de um pai hug com texto que quebra | Hug com texto quebrado mede diferente no pai e no filho (o falso positivo do #263) | Medir a altura hug depois da quebra do texto, do mesmo jeito nos dois | P2 |
| 270 | Um item de menu sem o atalho | O item de menu do guia não tem como esconder o atalho sem override no id interno da parte | Dar ao item de menu uma prop `shortcut` que pode ficar vazia | P3 |

- Funcionou bem: o `lint_design` nas duas pranchas da página 07 do guia deu zero erros e zero avisos depois que os três componentes entraram.

## 2026-11-29 · Prancha de seguir agente (Paprika local, Remote Control)

Tarefa: desenhar "Seguir agente" no workspace "App · nova interface (nov/2026)" (página "4b · Seguir agente": roster com Seguir, seguindo, seguindo em outra página, ocioso, parou; escuro e claro) com os componentes do guia, mais dois componentes novos na biblioteca ("Linha do agente · seguir", "Chip de seguir"). Frames em `docs/en-US/design/follow-agent/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 271 | Uma instância de "Linha da equipe" (280 px fixos) esticada dentro de um componente novo `fill` | `update_nodes {width: "fill"}` na instância é recusado ("width … come from the component"); a instância não estica no auto layout do pai | Aceitar `width`/`height` (`fill`, `hug`, número) como override de instância (#256) | P2 |
| 272 | Um componente "contorno de seguir" (anel de 2 px) sobre uma viewport de 870 × 851 | Mesma causa: a instância mantém o tamanho e `scale` mantém a proporção. O anel virou `outline {width: 2, offset: -2}` no frame Canvas | Mesmo conserto do #265; o erro poderia sugerir `outline` com offset negativo quando só se quer um anel | P3 |
| 273 | Trocar textos e cores de uma instância aninhada (linha do time dentro da linha do agente) | O componente externo não repassa props (nome, ferramenta, página) para a instância interna, e o formato de chave aninhada de `overrides` em `create_instance` não está documentado; foram `create_instance` + `find_nodes` + `update_nodes`, 5 chamadas por linha | Ligar um prop externo a um prop da instância aninhada; exemplo de chave aninhada em `create_instance` | P2 |
| 274 | Altura `hug` de um cartão de notas (linhas com texto `fill` que quebra) | `lint_design` acusou `layout-overflow` nos 10 cartões, com o PNG certo: o pai mede 399,6 px e os filhos vão até ~690 px. É o #263 de novo; a altura foi fixada à mão pelo `get_bounds` | Medir texto quebrado igual no pai e no filho (#263) | P1 |
| 275 | Saber se `update_nodes` aceita `propValues` numa instância | Aceita, mas a descrição não diz; descoberto tentando, porque `create_instance` tem | Citar `propValues` (e `slots`) na descrição de `update_nodes` | P3 |
| 276 | Achar nós por nome numa cópia de prancha de 470 nós | `find_nodes {exact: true}` funciona, mas é uma chamada por nome (~25 por prancha) | `find_nodes` com `names: [...]` devolvendo `{nome: [ids]}` | P3 |
| 277 | Pôr uma instância nova numa posição | `create_instance` não tem `index`; precisou de `move_nodes` depois | `index` em `create_instance`, como em `create_nodes` | P3 |

- Funcionou bem: `duplicate_nodes {parentId, place: "none"}` copiou uma tela inteira do editor com as instâncias; `bind.variant` + `bind.visible` em frames-invólucro trocaram o botão de ícone entre normal e pressionado pelo prop externo; slots aceitaram ícones lucide novos; `export_image` em escala 2; `lint_design` na página e nos frames da biblioteca em 0 depois dos ajustes; um id de origem errado deu erro claro e o script re-executável recuperou.

## 2026-11-29 · Prancha da atividade clicável e da pílula de ativos (Paprika local, Remote Control)

Tarefa: desenhar a linha clicável da "Atividade" (PR #293) e a pílula de agentes que acompanha os pontos (PR #295) no workspace "App · nova interface (nov/2026)", página "4c · Atividade e pílula", escuro e claro, com três componentes novos na biblioteca. Notas completas em `docs/en-US/design/activity-go/mcp-feedback.md`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 278 | Chamar `get_design_guide` como as outras ferramentas | Recusa `workspaceId` (`unknown argument`) | Aceitar e ignorar | P3 |
| 279 | Listar os componentes da biblioteca | `find_nodes` não filtra componentes; foi preciso ler um export fora do MCP | Filtros `component: true` e `instanceOf` devolvendo `componentProps` | P2 |
| 280 | Fazer backup do workspace inteiro | `GET /api/export` devolveu só as páginas carregadas (1.612 de 25.655 nós) sem avisar que estava incompleto; foi preciso `paprika export` no container | Carregar todas as páginas no export (ou `?full=1`) e marcar `partial: true` com os ids que faltam | P1 |
| 281 | Uma pilha de pontos sobrepostos que acompanha a quantidade | Não há `gap` negativo, então foram espaçadores invisíveis por variante | Aceitar `gap` negativo em linha e coluna | P3 |
| 282 | Passar uma prop do componente para uma instância aninhada | Cada instância precisou de um segundo `update_nodes` na cópia aninhada | `bind` de prop para prop de instância aninhada | P2 |
| 283 | Voltar a cor de um chip aninhado ao padrão dele | Um override igual ao padrão interno foi descartado e o override do componente de fora apareceu (bug) | Guardar o override quando difere do valor resolvido, ou responder "sem mudança" | P2 |
| 284 | Saber se um nome em `lintIgnore` existe | Qualquer nome é aceito sem checagem | Recusar regra desconhecida ou listar as regras no guia | P3 |
| 285 | Saber qual parte do componente falhou no contraste | O achado traz só o id da cópia profunda | Incluir o nome do nó e a parte do componente | P3 |

- Funcionou: `overlapping-boards` pegou uma prancha de 2.048 px por baixo do card de notas e sugeriu um lugar livre; `contrast` pegou um chip real de 3,62:1 numa instância aninhada.

## 2026-11-29 · Prancha do PAP-A-037 medir com Alt (rascunho na nuvem, Paprika local por Remote Control)

Tarefa: desenhar o overlay de medida com Alt (pai, ancestral, irmão alinhado, diagonal, sobreposição, sem Alt) no workspace "App · nova interface (nov/2026)", página "PAP-A-037 · Medir com Alt", escuro e claro, com `docs/en-US/design/draw-measure.mjs`. Iterado num `paprika serve` descartável na nuvem e rodado uma vez no Paprika local.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 286 | Desenhar um mock da interface do canvas (contorno de seleção, hover, linhas de medida) sobre um layout de mock | O `lint_design` (na nuvem) marcou cada peça do overlay como `covered-by-overlay` e pediu `front` no card do mock, o contrário da intenção | `lintIgnore` no nível da prancha para mock, ou pular a regra dentro de um frame marcado como mock | P3 |
| 287 | Uma guia tracejada que pinte também no WASM·GPU | Borda tracejada é só CSS (`non-solid-stroke-style` manda para o DOM), então a guia virou retângulos de 3 px | Pintar bordas tracejadas e pontilhadas no `displayList` | P3 |
| 288 | Achar no guia um componente de tecla ou de selo de valor | O guia não tem; o mais perto é a linha aninhada "Item de menu · atalho" dentro do `p7d-menu-item`, que não vira instância sozinha | Promover tecla e selo a componentes da biblioteca | P3 |
| 289 | Desenhar no Paprika local a partir de uma sessão na nuvem | O navegador embutido não estava disponível na thread; foi preciso uma sessão Remote Control buscar o branch num worktree e rodar o script | Deixar a nuvem alcançar o `/mcp` local pelo dispositivo ligado (ou entregar a prancha como arquivo importável) | P3 |

- Funcionou: `create_nodes` com filhos absolutos dentro de frames `layout: none` posicionou cada linha de medida certinho; o `render_screenshot` bateu com o canvas.

## 2026-11-30 · Prancha dos logos da tela de transição (rascunho na nuvem, Paprika local por Remote Control)

Tarefa: desenhar a tela de transição overview → canvas antes e depois (símbolos do padrão da marca com no máximo 38 × 38 px, nenhum cortado na linha do meio) no workspace "App · nova interface (nov/2026)", página "Transição · logos 38 px", escuro e claro, com `docs/en-US/design/draw-transition-logos.mjs`.

| # | Necessidade | O que aconteceu | Proposta | Pri. |
|---|-------------|-----------------|----------|------|
| 290 | Levar o padrão da marca (um `<pattern>` SVG de símbolos em `<use>`) para a prancha como vetor | O `import_svg` ignora `<pattern>` (e `<symbol>`), então as telas entraram como nós `image` PNG renderizados pelo componente; desenhar ~350 símbolos à mão como nós seria lento e pesado | Expandir um preenchimento `<pattern>` num grupo recortado com seus ladrilhos na importação (com limite de nós e aviso), ou criar um preenchimento repetido em frames | P3 |

- Funcionou: `create_nodes` aceitou nós `image` com `src` PNG em `data:` dentro de um card com auto layout; o `render_screenshot` bateu com o canvas.

## 2026-11-30 · Prancha do inspector e das alças da grade (Paprika local por Remote Control)

Tarefa: desenhar o inspector da grade (trilhas, gaps com elo, célula do filho) e as trilhas e alças de gap no canvas, no workspace "App · nova interface (nov/2026)", página "Grid · inspector e alças", escuro e claro, com `docs/en-US/design/draw-grid.mjs` e só componentes da biblioteca.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 291 | Alinhar guias tracejadas às células de um frame em grade de verdade | Um traço no frame em grade conta como borda, então as trilhas andaram 1 px e as guias desenhadas pelos valores declarados erraram; foi preciso tirar o traço | Devolver as trilhas resolvidas (início e tamanho de cada coluna e linha) no `get_bounds` ou numa leitura `get_grid` de um frame em grade | P2 |
| 292 | Manter a ordem das instâncias dentro de um frame com auto layout | `create_instance` não tem `index`, então cada instância precisou de um frame-invólucro para cair no lugar | Aceitar `index` em `create_instance`, como `create_nodes` e `move_nodes` | P3 |
| 293 | Esconder uma parte de uma instância cuja prop de texto está vazia | `lint_design` ainda acusa `empty-text` na parte escondida | Pular partes escondidas (e de um ramo escondido) no `empty-text` | P3 |

- Funcionou: o bento da prancha é um frame `layout.mode: "grid"` de verdade, e o `get_bounds` bateu com as células em que as guias foram desenhadas.

## 2026-11-30 · Screenshot de destaque do README (Paprika local por Remote Control)

Tarefa: trocar a imagem de destaque do README pelo app atual, mostrando a capa do workspace padrão "paprika". Um contêiner novo (`paprika:local` em bbed2ed9, porta 4788) recebeu o frame de capa escuro de "App · nova interface (nov/2026)" por `import_document`, com título e nomes trocados para inglês via `update_nodes`, e o editor foi capturado com Playwright.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 294 | Preencher o workspace padrão que um servidor novo cria | `import_document` sempre cria um workspace novo, então o "paprika" vazio teve de ser apagado depois (duas chamadas, com `confirmToken`) | Aceitar um `id` de destino (ou `replace: true`) no `import_document` para carregar o arquivo num workspace vazio existente | P3 |
| 295 | Tirar um screenshot limpo do editor um minuto depois da última escrita por MCP | O cursor do agente, o selo "working", o rótulo da ferramenta e o destaque amarelo do frame continuavam no canvas depois de 45 s numa aba recém-aberta; só reiniciar o servidor limpou | Expirar a presença do agente no servidor após pouco tempo ocioso (e quando a sessão MCP termina), e não repassar presença antiga para uma aba que conecta depois | P2 |
| 296 | Rodar um segundo servidor ao lado do do usuário em outra porta do host | Com `-p 4788:4777` toda requisição recebia `Host/Origin not allowed`, porque a checagem usa a porta em que o servidor escuta; precisou de `serve --port 4788` | Dizer o host e a porta esperados no corpo do 403, ou aceitar origens extras por uma flag | P3 |
| 297 | Adivinhar nomes de argumentos a partir de outras ferramentas | `update_nodes` quer `{id, props}` (não os campos no topo) e `render_screenshot` quer `rootId` (não `nodeId`); os dois erros diziam isso com clareza, o que deixou a correção rápida | Está bom assim; registrado só porque a dica "did you mean" poupou uma ida e volta | — |

- Funcionou: `set_workspace_cover` com `rootId` deu ao cartão do overview o frame de capa numa chamada só.

## 2026-12-02 · Prancha do campo de ampliação da imagem (Paprika local por Remote Control)

Tarefa: desenhar o campo "Ampliação" (suave ou pixelado) da seção Imagem do inspector no workspace "Interface · marca (nov/2026)", página "PAP-A-109 · Imagem nítida", escuro e claro, com `docs/en-US/design/draw-image-rendering.mjs` e os componentes de menu dropdown e item de lista do guia.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 298 | Deixar uma instância de dropdown da largura da coluna do inspector | `create_nodes` com `instanceOf` e `width: "fill"` manteve a largura do componente principal sem erro nem aviso; só o `lint_design` (`layout-overflow`) mostrou | Recusar o campo no create como o `update_nodes` faz, ou aceitar `fill`/`hug` numa instância como redimensionamento | P2 |
| 299 | Redimensionar essa instância depois | `update_nodes {width: "fill"}` foi recusado ("come from the component … edit the component, change scale or detach it"): claro, mas create e update tratam o mesmo campo de jeitos diferentes | Igual ao #298: uma regra só para as duas escritas | P2 |
| 300 | Dimensionar a coluna para os filhos caberem | `layout-overflow` informa a caixa do pai (246 × 58,8), mas não a largura do filho (280), então a conta da borda custou uma rodada a mais | Incluir a largura do filho que estoura e quanto ele estoura | P3 |

- Funcionou: o script redesenhou a própria página no lugar (apaga e recria) sem mexer no workspace ativo.

## 2026-12-02 · Prancha de um estilo só de barra de rolagem (servidor na nuvem e depois Paprika local por Remote Control)

Tarefa: desenhar "Barras de rolagem · um estilo só" (a lista numa ScrollArea, uma região com overflow nativo, a caixa de texto do novo apontamento e um menu aberto, escuro e claro) com `docs/en-US/design/draw-scrollbars.mjs`, primeiro num `paprika serve` na nuvem carregado de um export e depois no workspace "Interface · marca (nov/2026)" da máquina do usuário.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 301 | Screenshot num servidor na nuvem com Chrome instalado | `render_screenshot` falhou com "Chromium build 1243 is installed, but Playwright expects build 1255", embora `/usr/bin/google-chrome` existisse; só o `PAPRIKA_CHROMIUM` resolveu | Quando o build do Playwright não bate, tentar um Chrome do sistema no PATH antes de desistir, e dizer qual tentou | P3 |
| 302 | Desenhar uma lista que transborda de propósito para mostrar a rolagem | `lint_design` acusou `layout-overflow` dez vezes em filhos de um frame com `clip: true` | Não contar transbordo dentro de frame que recorta, ou dizer no aviso que `lintIgnore` serve para contêiner de rolagem | P3 |
| 303 | Filtrar `find_nodes` por página | `pageId` foi recusado ("valid arguments: exact, limit, name, text, type, within, workspaceId"); o filtro de página é `within`, enquanto as outras ferramentas falam em página | Feito (2026-12-10, PAP-A-208): `pageId` é alias de `within` | — |
| 304 | Ler por HTTP o documento de um workspace que não está ativo | `GET /api/workspaces/<id>/document` dá 404; só o MCP com `workspaceId` lê | Criar a rota só de leitura, ou apontar a ferramenta MCP no corpo do 404 | P3 |
| 305 | Conferir à mão as bordas decorativas dos cartões | `non-text-contrast` acusou toda borda de cartão (1,26–1,43:1) em toda prancha, embora sejam o `--color-line` do tema | Deixar um token ou frame marcar o traço como decorativo uma vez, em vez de `lintIgnore` por nó | P3 |

- Funcionou: as instâncias `p7d-item`/`p7l-item` do guia aceitaram `propValues` (rótulo e check) no create, e o redesenho não mexeu no workspace ativo.

## 2026-12-02 · Melhorias da landing a partir de pinos (Paprika local por Remote Control)

Tarefa: ler os cinco pinos "Apontar para a IA" que o mantenedor deixou na landing no workspace "Site · LP e docs (nov/2026)", desenhar a proposta numa cópia do frame desktop (captura real do app no herói, ícones na navegação, uma seção de demos, cards de "O que o seu agente consegue fazer" mais ricos, todas as checagens) e depois levar tudo para `apps/site/scripts/draw-landing.mjs`, gravando a mídia no app real com `apps/site/scripts/record-landing-media.mjs`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 306 | Saber para onde aponta um pino de área | `list_pins` devolve só `region` para um pino desenhado sobre uma área, então ligar o pino aos nós exigiu um `render_screenshot` com `grid` e ler coordenadas no olho | Incluir `nodes` em cada pino: os frames de cima que a região cruza, com nome | P2 |
| 307 | Recortar uma seção de um frame alto em escala legível | Num frame de 1280 × 5727 o render é limitado a 4096 px antes do recorte: `region` com `scale: 1.5` voltou com 902 px de largura, e uma região abaixo de y = 2730 falhou com "region is outside the frame (0,0 to 1280×2730)", o tamanho limitado e não o do frame | Recortar antes do limite (renderizar só a região) | P2 |
| 308 | Renderizar uma seção da página sozinha | `render_screenshot` com `rootId` de uma seção de largura `fill` saiu com 1347, 1524 e 1927 px (uma largura por seção), e o grid dela se rearranjou. Contorno: pôr a seção em 1280, renderizar e voltar | Dimensionar a raiz pelo layout do pai, como faz o `get_bounds` | P2 |
| 309 | Um selo semitransparente sobre uma imagem | `fill: "rgba(16, 19, 31, 0.8)"` num frame hug com `layoutPositioning: "absolute"` não pintou no `render_screenshot`; um token no mesmo nó pintou | Conferir o renderer com fills rgba em frames hug posicionados | P3 |
| 310 | Dar nome ao cursor do agente | O rótulo do cursor é o User-Agent do HTTP até a primeira `/`. Escritas com `workspaceId` explícito num workspace que não era o ativo não mostraram cursor na aba aberta nele; o cursor só apareceu depois do `open_workspace`. O `landing-proposal/1` de um script deixou um cursor parado até o servidor reiniciar | Documentar as duas coisas (`User-Agent: nome/versão`, presença só no workspace ativo) ou usar o nome do `clientInfo` do `initialize` | P3 |
| 311 | Mostrar o agente trabalhando numa escrita que não muda nada | Pôr num texto o valor que ele já tinha não gravou passo nem mostrou cursor | Tudo bem assim, mas dizer no `update_nodes` que uma escrita sem efeito é ignorada | P3 |

- Funcionou: `claim_pin` / `resolve_pin` moveram a interface do pino como uma pessoa vê, o que fez da demo do pino um script só.
- Funcionou: o "Desfazer este passo" do painel de histórico num passo do agente manteve o passo mais novo, como descreve `docs/pt-BR/canvas.md`; virou uma das demos da landing.

## 2026-12-02 · Prancha de exportar sprite (Paprika local por Remote Control)

Tarefa: desenhar "PAP-A-112 · Exportar sprite" (o diálogo de exportar com um sprite selecionado: campo Frame, os formatos de sprite na lista, folha de sprites, GIF animado e PNG por frame, escuro e claro) no workspace "Interface · marca (nov/2026)" com `docs/en-US/design/draw-sprite-export.mjs` e os componentes do guia.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 312 | Pôr duas instâncias de dropdown de 280 px lado a lado num diálogo de 280 px | Instâncias mantêm a largura do componente principal (como em #298/#299), então o par transbordou e se sobrepôs; a prancha voltou para um campo por linha | Igual ao #298: aceitar `fill` numa instância como redimensionamento | P2 |
| 313 | Saber por que um filho de 280 px transborda um frame de 320 px com padding de 20 px | A borda de 1 px fica dentro da caixa e sobram 278 px; o `layout-overflow` não disse que a causa era o traço | Citar o traço no aviso quando é ele que causa o transbordo | P3 |
| 314 | Acertar uma largura com `update_nodes` | `{id, width}` falhou com "expected record, received undefined at updates[0].props" | Dizer no erro a forma esperada (`{id, props: {...}}`) | P3 |
| 315 | Ler ids do `find_nodes` num script | A resposta são linhas como `frame#id "nome" …`, não JSON, então o script extraiu com regex | Incluir `structuredContent` com ids e nomes | P3 |
| 316 | Ler o lint só da prancha | Avisos de dentro das instâncias do guia (um `layout-overflow` no "Exportar imagem") vieram misturados aos da prancha | Opção para pular o que está dentro de instâncias, ou agrupar esses avisos sob a instância | P3 |

- Funcionou: as instâncias de Checkbox e Botão do guia aceitaram estado e rótulo por `propValues` (o estado do Checkbox é uma variante, `estado: "marcado"`, não booleano).

## 2026-12-02 · Prancha do aviso de versão nova (Paprika local via Remote Control)

Tarefa: desenhar "Aviso de nova versão" (o menu lateral do overview com a versão, o diálogo Sobre que liga a checagem, o item **Nova versão** e o diálogo de atualizar com um prompt para o agente, escuro e claro) no workspace "Interface · marca (nov/2026)" com `docs/en-US/design/draw-update-notice.mjs` e os componentes do guia, depois aplicar os dois pinos do mantenedor.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 317 | Saber quais campos de nó este servidor aceita | `textDecoration` foi recusado no meio do `create_nodes` ("unknown fields for text: textDecoration") pela imagem local; o script só descobriu pelo erro | Informar a versão do servidor no `get_design_guide` e no erro de campo desconhecido | P3 |
| 318 | Trocar o ícone de uma instância (um ícone de download no item de navegação do guia) | `override "d" in "<path>" is not allowed`: as cópias só aceitam fill, color, text, src, alt, visible, opacity e runs. O contorno tirou o item do auto layout: um frame com a instância e um path por cima do ícone escondido | Um slot de ícone (ou `d` como override permitido) nos componentes cuja parte se chama "Ícone" | P2 |
| 319 | Lintar todas as raízes que uma prancha desenha | O script lintava só a primeira raiz e imprimiu `ok: true` enquanto a raiz clara tinha dois erros de contraste; o `lint_design` com `rootIds` mostrou | Nada no servidor: scripts de prancha lintam todas as raízes (corrigido neste script) | P3 |
| 320 | Confiar no `layout-overflow` em colunas hug | Uma coluna hug com um diálogo hug dentro foi medida 58 px mais baixa que o filho, embora o render mostre tudo | Medir os pais hug depois dos filhos na regra de overflow | P3 |
| 321 | Redesenhar uma página com segurança | O `redrawBoardPage` apaga a página antes do `create_nodes`; quando a escrita falhou, não ficou claro se a página antiga já tinha ido | Criar a página nova primeiro e apagar a antiga só depois que a escrita der certo | P3 |

- Funcionou: `claim_pin` e `resolve_pin` ancoraram de novo os dois pinos nos nós redesenhados, e o mantenedor os viu resolvidos na página nova.

## 2026-12-03 · Prancha "Enviar sugestão" (ensaio na nuvem, depois Paprika local por Remote Control)

Tarefa: desenhar "Enviar sugestão" (um item novo na seção Comunidade do overview, um bloco no Sobre, o diálogo que lista o que vai junto com o issue e uma ilustração do issue form do GitHub pré-preenchido, escuro e claro) no workspace "Interface · marca (nov/2026)" com `docs/en-US/design/draw-suggestions.mjs` e os componentes do guia.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 322 | Um campo de texto de uma linha para o resumo | O guia tem campo de busca e área de texto, mas nenhum campo simples de uma linha; a prancha usou a área de texto com 72 px | Criar um componente "Campo de texto" (rótulo, placeholder, contador, foco) na página 07 | P2 |
| 323 | Trocar o ícone de três itens de navegação | Igual ao #318: cada um vira um frame com a instância de ícone escondido e um path por cima, e os itens saem do auto layout | Slot de ícone nas partes "Ícone" (ver #318) | P2 |
| 324 | Deixar uma linha em branco num bloco monoespaçado | Um texto com `" "` é marcado `empty-text`; o script teve de pôr um frame espaçador de 8 px | Tratar texto só com espaço e altura de linha definida como intencional, ou dizer isso na dica | P3 |
| 325 | Ler o lint da própria prancha | 31 avisos `non-text-contrast` vêm dos traços de campos e divisórias do próprio guia dentro das instâncias e escondem os poucos que são da prancha | Igual ao #316: pular ou agrupar achados dentro de instâncias | P3 |
| 326 | Um PNG da prancha pela imagem Docker local | O `render_screenshot` pelo `paprika-render` (sem Chromium) avisou "13 nodes are not drawn yet": todo texto em JetBrains Mono saiu em branco (bloco do template, campo de ambiente e barra de URL da ilustração do GitHub) e o diálogo "sem ambiente" saiu cortado embaixo; a mesma prancha renderizada com Chromium saiu inteira | A imagem local era anterior ao PAP-A-122: na v0.3.0 JetBrains Mono e monospace saem renderizados. Com a imagem reconstruída na v0.3.0 o texto monoespaçado aparece, mas o diálogo "sem ambiente" continua cortado abaixo dos botões e o último bloco encosta na borda de baixo da prancha, enquanto o Chromium desenha os dois inteiros: é a altura hug estimada para fontes fora da Inter (PAP-A-133). O glifo "▾" também saiu como caixa vazia (sem glifo nas fontes embutidas). Segue aberto: listar no aviso quais nós ficaram de fora e por quê | P3 |
| 327 | Desenhar a prancha de papéis do Time no Paprika do mantenedor | Uma coluna em hug com uma faixa de texto quebrado mediu 450 px enquanto o `paprika-render` desenhou ~468 px e cortou o rodapé do painel; o "⋯" (U+22EF) saiu como caixa vazia sem aviso do `lint_design` | Mesma raiz da PAP-A-133 (altura em hug com texto quebrado); o `lint_design` deve apontar caracteres que nenhuma fonte embutida cobre, como o `render_screenshot` já faz | P3 |

- Funcionou: importar o export do guia com `paprika import` num banco descartável deixou o script rodar inteiro na nuvem antes de mexer no Paprika do mantenedor.

## 2026-12-03 · Montar um design system para as telas do PAP-A-143/144 (nuvem, MCP por HTTP)

Tarefa: encher o workspace de demonstração com tokens, dois componentes e quatro regras por `apply_ops` e `set_design_rules`, e depois capturar a página Design system e a Revisão.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 334 | Centralizar o rótulo de um componente com `align`/`justify` no `create` | `unknown fields for frame: align, justify`; eles ficam dentro de `layout` | O erro poderia dizer "você quis dizer layout.align / layout.justify", como já faz com argumentos desconhecidos | P3 |
| 335 | Um token em `layout.gap` num caso de teste | `token "$font.body" resolved to "Inter", expected a length` foi claro e nomeou o campo | Está bom assim | - |

- Funcionou: `set_design_rules` aceitou quatro regras com checagem numa chamada e o `get_design_system` devolveu na hora com `source: "local"` e `version` nova.
## 2026-12-03 · Pranchas de design system e bibliotecas (Paprika local por Remote Control)

Tarefa: desenhar "ADR 0019 · Página de design system" (`docs/en-US/design/draw-design-system.mjs`) e "ADR 0007 · Bibliotecas" (`docs/en-US/design/draw-libraries.mjs`), escuro e claro, como páginas novas do workspace unificado "Paprika" (ybtt2h84fl), com os componentes do guia (página 07) em todo controle.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 328 | Conhecer os componentes do guia e suas props antes de desenhar | Nenhuma chamada do MCP lista componentes com props, variantes e partes; o script leu com Python um export de 38 MB do workspace unificado (50.882 nós) para achar chaves, nomes de props e ids de partes | `get_design_system` com `include: ["components"]` (ADR 0019) | P1 |
| 329 | Deixar mais estreita uma instância de largura fixa (Campo numérico 160 px, Menu dropdown 280 px) | `width` na raiz da instância foi aceito sem erro e ignorado: as instâncias mantiveram o tamanho e vazaram da linha (só `layout-overflow`) | Respeitar `width` na raiz da instância, ou recusar com o motivo, como já acontece com overrides nas partes | P2 |
| 330 | Um item de menu sem atalho e com rótulo longo ("Carregar biblioteca…") | O rótulo do Item de menu do guia tem 100 px fixos; `width` não é override permitido numa parte ("root: fill; copies: fill, color, text, …"), então o rótulo quebrou. Contorno: esconder a parte do atalho, deixar o rótulo transparente e pôr um texto por cima | Rótulo com `width: "fill"` no componente do guia; permitir `width` (fill/hug) como override de cópia | P2 |
| 331 | Uma instância de altura hug cujo texto quebra mais que o padrão do componente | Um Toast de status com descrição mais longa saiu cortado embaixo, e colunas hug com instâncias de notas quebradas acusaram `layout-overflow` enquanto o render as mostrava inteiras | Mesma raiz do #320 e da PAP-A-133: medir de novo instâncias hug depois dos overrides de texto | P3 |
| 332 | Ler o lint da própria prancha | 120 avisos `non-text-contrast` de traços dentro das instâncias do guia | Igual ao #316/#325 | P3 |
| 333 | Redesenhar a prancha do design system com uma nota de lint mais longa (regra herdada) | Cenário 4 (coluna, altura hug) mediu 464 px enquanto `get_bounds` pôs os filhos em 481,4 px (19,6 + 52,2 + 385,6 mais dois gaps de 12 px), e o `paprika-render` cortou o bloco de código na caixa da coluna. O hug da coluna discorda das caixas que a mesma chamada devolve para os filhos. Contorno: um frame de folga de 8 px no fim da coluna | Mesma raiz do #331 e da PAP-A-133; até a correção, `get_bounds` ou `lint_design` darem a altura hug de que o pai precisaria, para o script distinguir um vazamento real deste | P2 |

- Funcionou: toda ferramenta aceitou `workspaceId`, então as duas páginas foram desenhadas em ybtt2h84fl sem trocar o workspace ativo, e preenchimentos como `$docs.dark.bg` resolveram contra os tokens reais do workspace.

## 2026-12-04 · Biblioteca no canvas (PAP-A-148 parte 2, nuvem, MCP por HTTP num teste E2E)

Tarefa: semear uma biblioteca com dois componentes (um `libraryHidden`), usar um deles num workspace com `create_instance` + `libraryId` e conduzir o cabeçalho e o diálogo de publicar novos. Sem prancha nova: as seções 2 e 6a da prancha aprovada (página mb3i3r7xig) foram implementadas como desenhadas.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 336 | Arredondar os cantos de um componente | `create_nodes` com `cornerRadius` falhou o lote inteiro com "unknown fields for frame: cornerRadius"; o campo é `radius`. O erro nomeia o campo errado, mas não o certo | Num campo desconhecido, sugerir o conhecido mais próximo ("did you mean `radius`?"), como os erros de op já fazem com ids de nó | P2 |
| 337 | Fazer um workspace mostrar a página de sistema da biblioteca | `load_library` sozinho carrega a biblioteca mas não traz cópia, então a página **Libraries** só aparece depois do primeiro `create_instance` com `libraryId`; a descrição da ferramenta diz isso, o resultado não | Dizer no resultado de `load_library` que os componentes chegam no primeiro uso (ou com `update_library`) e quantos estão disponíveis | P3 |

- Funcionou: `create_instance` com `libraryId` carregou e pôs o componente numa chamada só, na primeira página do workspace, nunca na página de sistema.

## 2026-12-04 · Prancha da primeira configuração e do destravar (PAP-A-185, servidor de teste na nuvem e depois o Paprika local)

Tarefa: desenhar as telas de login em página inteira (perfil, códigos de recuperação, agente, destravar, erros, configuração em andamento, prazo) no escuro e no claro com `docs/en-US/design/draw-first-setup.mjs`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 338 | Mostrar seis códigos de 23 caracteres em duas colunas | Duas linhas `width: "fill"` de texto mono num cartão de 316 px quebraram cada código em duas linhas sem aviso; só o PNG mostrou | O `lint_design` apontar um texto que quebra dentro de uma linha hug ou fill quando o conteúdo não tem espaços (códigos, URLs, ids), ou o `get_bounds` informar a quebra | P3 |
| 339 | Ler o lint da prancha | 25 avisos `small-text` para textos de apoio de 11 px que a prancha usa de propósito | Deixar o script de prancha marcar uma subárvore como documentação (`lintIgnore` na raiz herdado pelos filhos) | P3 |

- Funcionou: o `redrawBoardPage` redesenhou os dois temas numa execução, e o `render_screenshot` de cada raiz gerou os PNGs sem navegador na nuvem.

## 2026-12-04 · Prancha de UI do rigging de pixels (ADR 0022, Paprika local via MCP)

Tarefa: desenhar a UI de rigging de pixels (frames 1440×860 escuro e claro mostrando o toggle de esqueleto na barra flutuante, overlay FK no canvas, abas Paleta/Rig no painel direito, árvore de bones, pose de repouso, pose por frame, vínculos de camadas, botões de bake e marcador de pose na linha do tempo) numa página nova `ADR-0022 · Pixel Rigging` do workspace `Paprika` (`ybtt2h84fl`), e capturar os dois frames em `docs/en-US/assets/boards/ADR-0022/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 340 | Criar uma página nova e desenhar dois frames num workspace de 53 mil nós | `create_page` e `create_nodes` em `ybtt2h84fl` levaram mais de dois minutos cada porque a validação e serialização do workspace inteiro rodam em todas as páginas a cada escrita | Validar e serializar apenas as páginas sujas em mutações confinadas a uma página (`create_page`, `create_nodes` com `parentId` numa única página) | P2 |
| 341 | Desenhar conectores da árvore de bones e ícones em rótulos de texto | O `render_screenshot` avisou sobre glifos ausentes para caracteres Unicode de desenho de caixa/símbolos (`└`, `🦴`) na Inter, que saíram como caixas vazias até serem trocados por ASCII/vetores | Fazer o `lint_design` apontar codepoints ausentes nas fontes embutidas (mesma raiz do #327) | P3 |

- Funcionou: passar `workspaceId: "ybtt2h84fl"` manteve o workspace ativo do mantenedor intacto, e o `render_screenshot` gerou PNGs nítidos de 1440×860 no escuro e no claro diretamente.

## 2026-12-04 · Prancha do painel de configurações (PAP-A-184, servidor de teste na nuvem, depois o Paprika local)

Tarefa: desenhar a página de configurações (Perfil, Segurança, Agentes, Backups, Time), os diálogos (novo agente, token mostrado uma vez, revogar, novos códigos de recuperação), a entrada e as regras, no escuro e no claro, com `docs/en-US/design/draw-settings.mjs`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 342 | Quebrar o texto de apoio sob um campo | Um texto com quebra numa coluna de largura fixa fica com altura de uma linha se o script não definir a altura, então o `draw-settings.mjs` estima as linhas pela contagem de caracteres (`wrapped`); a estimativa deixou um "-" sozinho na segunda linha, que só o PNG mostrou | Deixar um texto com `width` definido e `height: "hug"` crescer até a altura com quebra (o bug conhecido do hug), ou devolver a contagem de linhas medida no `create_nodes` | P2 |
| 343 | Deixar uma célula de tabela vazia | Um texto vazio numa linha gerou `empty-text`; o script agora põe um retângulo espaçador na célula | Aceitar `text: ""` em célula de espaço sem aviso de lint, ou oferecer um nó `spacer` | P3 |
| 344 | Ler o lint dos dois temas | Rodar o lint uma raiz por vez imprimiu dois relatórios longos; o `lint_design` com `rootIds` e `issues: false` dá um resumo só | Citar `rootIds` no exemplo da descrição do `lint_design` | P3 |

- Funcionou: o mesmo script desenhou a prancha no servidor de teste da nuvem e no Paprika local sem erro do MCP; o `render_screenshot` gerou os dois PNGs de 3016×2609.

## 2026-12-08 · Prancha de Explorar e Federações (PAP-A-173/174, Paprika local com login, por Remote Control)

Tarefa: desenhar a prancha "ADR 0020 · Explorar e Federações" (11 cenas, escuro e claro) com `docs/en-US/design/draw-federation-explore.mjs` no Paprika do mantenedor, que agora roda com login.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 345 | Ligar os scripts de prancha a um Paprika com login | O `/mcp` respondeu 401 ao cliente das pranchas, que não mandava cabeçalho; o `board-mcp.mjs` agora lê `PAPRIKA_TOKEN` (um token de agente `ppk_`) | Documentar o token para scripts junto do guia das pranchas | P3 |
| 346 | Exportar o workspace do guia para `PAPRIKA_GUIDE_EXPORT` | O `/api/export` recusa token de agente e o `paprika export` pede a senha do banco cifrado, então o guia foi montado com `get_nodes` só com os 24 nós que o script usa | Uma ferramenta `export_workspace` no MCP (ou `/api/export` para tokens de agente com escopo de leitura) | P2 |
| 347 | Diálogos com texto longo quebrado | Os dois diálogos de consentimento (altura hug) saíram cortados no fim, sem os botões, até ganharem altura fixa e uma folga (a estimativa do hug, PAP-A-133) | Igual ao #342: crescer o texto quebrado até a altura medida | P2 |

- Bom: uma rodada desenhou os dois temas, o `lint_design` não achou erros, e a prancha ficou numa página própria sem mexer no workspace ativo.

## 2026-12-09 · Mover os componentes do Paprika para uma biblioteca (Paprika local 0.8.0 pelo MCP)

Tarefa: criar uma biblioteca com as três páginas do workspace `Paprika` (`ybtt2h84fl`) que guardam os 308 componentes (`Marca · Componentes`, `App · Biblioteca da marca`, `Bibliotecas · Componentes da proposta`) com o `create_library` no modo mover, vincular de volta e apagar essas páginas. Bloqueado: o move falhou duas vezes e nada foi alterado.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 348 | Mover páginas que têm um grupo | O `create_library` com `fromWorkspace` falhou com `building the library: op[1]: a group's width/height follow its children`: o `buildTree` copia o `width`/`height` guardado de cada grupo para as operações `create`, que o `create` recusa num grupo. Converter os 10 grupos em frames passou desse ponto (depois foi desfeito) | Deixar `width` e `height` de fora de um grupo no `buildTree` (usado pelo move, pelo `create_instance` com biblioteca e pelo `update_library`), com um teste Go que move uma página com grupo | P1 |
| 349 | Mover componentes cujas instâncias internas preenchem um slot com um nó fora do componente | Falha seguinte: `copying from library … v1: instance "lib-…": slot "icone" node "lib-…" does not exist`. Os componentes do guia e do app preenchem slots de ícone com nós "Peça" guardados num frame à parte da página; a cópia vinculada leva só a subárvore do componente, e o slot aponta para nada | Levar os nós de slot que um componente usa para a biblioteca e para a cópia vinculada (planMove e planCopies, como dependências do componente), ou fazer o `create_library` listar todos esses slots antes, em vez de falhar no primeiro | P1 |
| 350 | Saber se um move vai funcionar antes de rodar | Cada falha só aparece depois que a biblioteca foi criada, publicada e apagada de novo, e cita um nó com os ids da biblioteca nova, não os do workspace | Um `dryRun` no modo mover do `create_library` que liste todos os bloqueios com ids do workspace | P2 |

- Funcionou: um move que falha não deixa biblioteca para trás e não mexe no workspace (`list_libraries` e o hash dos nós ficaram iguais).
- Corrigido na mesma branch: #348 (o `buildTree` deixa de fora os campos que um grupo ou conector deriva) e #349 (o conteúdo de slot fora de um componente entra no snapshot da biblioteca, na página Components do move e nas cópias vinculadas, antes das cópias que o usam).

Depois da correção (mesmo dia, build local do PR #510): o move funcionou (biblioteca `Paprika · Componentes`, 308 componentes, 4959 instâncias reapontadas), mas apagar as três páginas de origem foi recusado: 1298 instâncias de outras páginas preenchem slots com 229 nós "Peça" guardados nelas, que o move não toca. Eles foram para uma página nova, `Peças de slot`, e as páginas foram apagadas num só lote.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 351 | Apagar as páginas de origem depois de um move | O `create_library` move os componentes mas deixa nas páginas de origem o conteúdo de slot que as instâncias do próprio workspace usam, então o `delete_nodes` nelas falha na primeira referência de slot de fora, um nó por vez | O move informar as referências de slot de fora para suas páginas (ou oferecer levar esse conteúdo para uma página que fica), para "mover e apagar as páginas" ser duas chamadas | P2 |
| 352 | Achar todo nó que aponta para uma subárvore | Nenhuma ferramenta lista quais instâncias apontam para dentro de uma página via `slots`; precisou do outline, 7 chamadas de `get_nodes` com 200 ids (cada uma acima do limite do resultado) e um script | Um filtro no `find_nodes` como `slotRefsInto: <id>`, ou `delete_nodes` com `dryRun` listando todos os bloqueios | P2 |


## 2026-12-10 · Prancha da primeira configuração do login pelo Docker (Paprika local 0.8.0 via MCP, login ligado)

Tarefa: desenhar a prancha "Login · link de configuração" (PAP-A-197) com `docs/en-US/design/draw-setup-link.mjs` no workspace `Paprika` (`ybtt2h84fl`).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 353 | Gravar qualquer coisa num workspace com um slot quebrado | `create_page` só com `{name}` falhou com `instance "vo13tuwpgi-…": slot node "spr-d-…" does not exist`: 50 instâncias "Seção · ação" guardavam um slot `icone` apontando para nós que sumiram no move para a biblioteca (ver #349–#351), e toda escrita valida o documento inteiro, então a prancha só saiu depois que o dono autorizou limpar esses slots (`update_nodes` com `"slots.icone": null`, um passo de desfazer) | Validar só o que a op toca, e tratar slot que aponta para nó inexistente como vazio ao renderizar, para uma referência solta antiga nunca travar escritas sem relação (PAP-A-203) | P1 |
| 354 | Achar todos os slots quebrados de uma vez | `update_nodes` na primeira instância apontou a gêmea do tema claro, depois uma terceira: um bloqueio por chamada. Precisou de `find_nodes` em 432 instâncias e `get_nodes` para listar as 50 | Listar toda referência de slot solta num erro só (ou no `lint_design`), com os ids das instâncias | P2 |

- Bom: com os slots limpos, uma execução desenhou os dois temas e o `lint_design` não achou erros.


## 2026-12-10 · Prancha para desligar os atalhos de uma tecla (Paprika local 0.8.0 pelo MCP, login ligado)

Tarefa: desenhar a prancha "PAP-A-199 · Atalhos de uma tecla" com `docs/en-US/design/draw-single-key-shortcuts.mjs` no workspace `Paprika` (`ybtt2h84fl`), página `7i00otpkmw`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 355 | Criar uma instância de componente do guia da marca pela chave | `create_nodes` com `instanceOf: "lib-d-pilula"` falhou com `component does not exist`: desde o move para a biblioteca "Paprika · Componentes" (`8dsnfq2x8l`) o workspace só tem cópias ligadas com ids gerados (`lib-8dsnfq2x8l-…`), com a chave em `libraryRef.key`. Foi preciso ler os 328 filhos da página Libraries para mapear, e todo script feito com o kit do guia quebrou | Aceitar `instanceOf: { libraryId, key }` (ou uma chave de biblioteca) no `create_nodes`, como o `create_instance` faz | P1 |
| 356 | Achar a cópia local de um componente da biblioteca | `find_nodes` não filtra por `libraryRef.key`: uma busca por nome ("Dica") devolveu 4 cópias | Filtro `libraryKey` no `find_nodes` | P2 |
| 357 | Ler 100 nós grandes de uma vez | `get_nodes` com 100 ids de instâncias grandes voltou sem o array `nodes` (o script falhou com `ns is not iterable`); com 20 ids funcionou | Responder sempre `{ nodes, truncated }`, dizendo quantos ficaram de fora | P2 |
| 358 | Coluna que abraça uma instância de texto quebrado | O hug da coluna "Regras" saiu 17,4 px menor que o filho "Nota do inspector" com texto quebrado, e o clip cortou a nota; contornado com altura fixa de 392 | Medir o texto das instâncias na largura final no passe de hug, com teste de ouro | P1 |
| 359 | Exportar o guia com os ids das cópias locais | O export do guia continua manual (como no #346) e agora também precisa do mapa chave → cópia local (o script lê `libraryCopy` dele quando existe) | `export_workspace` ou `get_component` devolver o id da cópia local | P2 |

- Visto na prancha: no tema claro as pílulas "Conectado" e "PT" ficam sem fundo visível contra o painel (conferir `lib-l-pilula`).
- Bom: o `lint_design` achou 0 erros (21 avisos de contraste não textual da borda `line`, 196 infos de cor crua).


## 2026-12-11 · Prancha do painel "Conectar seu agente" (Paprika local 1.0.0 pelo MCP)

Tarefa: desenhar as pranchas clara e escura do painel "Conectar seu agente" com `docs/en-US/design/draw-connect-agent.mjs` num servidor `paprika serve` local e exportar as capturas em `docs/en-US/assets/boards/connect-agent/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 360 | Coluna `hug` envolvendo texto multilinha `fill` dentro de uma `row` | A coluna de texto do aviso de token (`w: "fill"`, `h: "hug"`) dentro do banner horizontal gerou aviso `layout-overflow` porque a altura da coluna saiu em 37,6 px para o texto quebrado em 2 linhas | Medir a altura do texto quebrado `fill` na largura resolvida da `row` antes de fechar a altura `hug` do pai (semelhante ao #358) | P2 |

- Bom: o `lint_design` pegou na hora um erro de contraste WCAG no claro (`#177A87` sobre `#E0F2F5`, 4,36:1 → corrigido para `--color-select-soft-ink` `#167683`) e um estouro horizontal no card 1 antes de qualquer código web ser escrito; as duas pranchas fecharam com 0 erros.


## 2026-12-13 · Sessão real de design (~3.000 nós em 5 páginas) e prancha PAP-A-213

Contexto: relato de uma sessão real de agente em múltiplas páginas (~3.000 nós em 5 páginas usando `lint_design` → `render_screenshot`, tokens/bibliotecas e fluxo de pins `claim` → editar → `resolve` → `release_nodes`), além da prancha claro/escuro do `PAP-A-213` (`docs/en-US/design/draw-left-panel-search.mjs`, `docs/en-US/assets/boards/PAP-A-213/`).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 361 | Clonar uma tela com 100+ nós (App Shell) sem estourar o limite de saída | `duplicate_nodes` devolve `map`, `ids` e `created` completos de todos os nós clonados, estourando o limite de contexto e salvando em arquivo; o agente precisa rodar um script local só para extrair 4 ou 5 IDs mapeados (`main`, `content_slot`, item da sidebar) | Adicionar parâmetro opcional `compact: true` (e/ou filtro de profundidade/nome) no `duplicate_nodes` devolvendo apenas raízes clonadas + mapa filtrado (PAP-A-214) | P1 |
| 362 | Corrigir um aviso `layout-overflow` de primeira sem chamadas extras de `get_nodes` | O `lint_design` pega bem estouros de largura/altura (inclusive os 2 px comidos por `stroke: { width: 1 }`), mas diz apenas algo como `row children leave 'Val Row' (236×28) on width: Sub`, exigindo `get_nodes` no pai e nos filhos para saber se passou 4 px ou 40 px | Incluir os números medidos no próprio aviso — ex.: `needed 244px, available 234px (268 - 2px stroke - 32px padding)` — e sinalizar quebra de linha inesperada dentro de altura fixa com `clip: true` (PAP-A-215) | P1 |
| 363 | Fazer ajuste transversal entre telas sem inflar o documento (~3.000 nós) | Replicar sidebar + topbar + breadcrumb em cada tela faz o documento crescer rápido, e ajustes transversais (ex.: mudar item do menu ou trocar o radius de 14 seletores em 7 telas) exigem buscar todos os IDs e atualizar um por um | Aceitar `ids: [...]` com `props` compartilhadas em `update_nodes` / `apply_ops` para edição em lote, e melhorar a ergonomia de instâncias com slots + prop de item ativo para o App Shell ser um único componente (PAP-A-216) | P2 |
| 364 | Detectar glifos ausentes na fonte antes do screenshot | Caracteres como `▾` (U+25BE) na fonte `Barlow` só aparecem quebrados ao inspecionar visualmente o `render_screenshot` | Adicionar regra no `lint_design` avisando quando um texto usa codepoints não suportados pela fonte configurada no nó (PAP-A-217) | P2 |
| 365 | Filho com largura exata dentro de card com borda em auto-layout sem descontar 2 px na mão | Com `border-box`, um filho `width: 1120` dentro de um card `1120` com borda de 1 px estoura em 2 px quando não se usa `"fill"`, obrigando a descontar 2 px manualmente em todo card com borda | Mostrar explicitamente o desconto de `stroke` na mensagem de `layout-overflow` do `lint_design` (#362 / PAP-A-215) e recomendar `width: "fill"` no aviso/guia | P2 |

- Bom: as pranchas do `PAP-A-213` (`claro.png`, `escuro.png`) passaram no `lint_design` com 0 erros e 0 avisos de `layout-overflow` no servidor vivo.


## 2026-12-14 · Prancha da página de Downloads (`Site · Downloads` no workspace `Paprika`, MCP por HTTP)

Tarefa: desenhar a página bilíngue de Downloads (`apps/site/scripts/draw-downloads.mjs`) na página `Site · Downloads` (`9li3j31v99`) do workspace `Paprika` (`ybtt2h84fl`), exportar os PNGs em `docs/en-US/assets/boards/site/downloads-*.png` e redesenhar a navegação da landing (`apps/site/design/landing.paprika.json`).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 366 | Renderizar rótulos monoespaçados (`JetBrains Mono`) e o lockup SVG inline (`data:image/svg+xml;base64,…`) no `render_screenshot` | O `paprika-render` deixou espaço em branco nos textos com `fontFamily` começando em `JetBrains Mono` (não embutida no sidecar) e não pintou nós `image` com data URI `data:image/svg+xml` | Fazer fallback para a fonte embutida no `paprika-render` quando a família pedida não tiver face carregada, e rasterizar data URIs `image/svg+xml` (ou retornar aviso no resultado do screenshot) | P2 |
| 367 | Fazer parse do JSON retornado por `create_page` num script de automação | `create_page` anexou `1 open pin(s) for agents in this workspace: call list_pins, then act_on_pin.` logo após o `}` final no mesmo bloco de texto, quebrando `JSON.parse()` | Colocar avisos do workspace num segundo bloco `content` do MCP ou num campo JSON (`notice`) para `content[0].text` permanecer sempre JSON válido | P2 |

- Bom: o `lint_design` pegou estouro de quebra de linha nos metadados dos botões, estouro horizontal no cabeçalho de verificação no mobile e contraste de 2,75:1 na borda destacada do tema claro antes da implementação; os 4 frames (`downloads-dark`, `downloads-light`, `downloads-dark-mobile`, `downloads-light-mobile`) passaram com 0 erros e 0 avisos.


## 2026-12-14 · Prancha de Chat no canvas (PAP-A-159, Paprika local pelo MCP)

Tarefa: desenhar as pranchas clara e escura do Chat no canvas (`docs/en-US/design/draw-canvas-chat.mjs`) no workspace `Paprika` (`ybtt2h84fl`, página `"Chat no canvas (PAP-A-159)"`) e exportar as capturas em `docs/en-US/assets/boards/PAP-A-159/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 368 | Coluna `hug` envolvendo colunas `hug` aninhadas com texto quebrado `fill` | Um card com `height: "hug"` contendo colunas `height: "hug"` aninhadas e texto quebrado com `width: "fill"` subestimou a altura total em 36–38 px, gerando `layout-overflow` e recortando os filhos inferiores até receber altura explícita (mesma família do #358 e #360) | Resolver recursivamente a altura de texto quebrado `fill` dentro de contêineres `hug` aninhados durante o passe de `hug` do layout para que cards não precisem de alturas fixas em pixels | P2 |

- Bom: o `lint_design` apontou imediatamente um erro de contraste no modo escuro (`3,05:1` no selo do agente 2) e os deltas exatos em px do `layout-overflow` (`PAP-A-215`), fechando as duas pranchas com 0 erros e 0 avisos de estouro em uma iteração.


## 2026-12-18 · Pranchas do Paprika v2.0 sem feature flags (ADR 0028, Paprika local pelo MCP)

Tarefa: desenhar as quatro pranchas de UI da v2.0 (`v2-settings-community`, `v2-settings-fonts`, `v2-zoom-renderer`, `v2-connect-agent-updates`) no workspace `Paprika v2.0 · Zero Feature Flags` (`m71eod65bv`, página `"Telas v2.0"`) e exportar PNGs claro + escuro em `docs/en-US/assets/boards/v2-zero-flags/`.

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 369 | Coluna `hug` com `layoutGrow: 1` + `width: "fill"` dentro de uma `row` envolvendo texto de várias linhas | Uma coluna dentro de uma `row` com `layoutGrow: 1` e `width: "fill"` (ex.: descrição ao lado de um interruptor) calculou a altura `hug` como uma única linha, recortando o texto quebrado até receber largura numérica explícita (mesma causa-raiz do #368) | Propagar a largura resolvida de `layoutGrow` para o passe de quebra de texto de colunas `hug` aninhadas antes de fechar a altura da `row` | P2 |

- Bom: o `lint_design` mostrou os deltas exatos (`needed` vs `available`) nos 5 nós com `layout-overflow` e o contraste nas bordas dos campos; após trocar as colunas flex com quebra por larguras explícitas e escurecer as bordas de input para `$muted`, as 4 pranchas passaram no `lint_design` com 0 erros e 0 avisos nos modos claro e escuro.


## 2026-12-20 · Prancha de UI para sprites agrupados e componentes (Paprika local pelo MCP)

Tarefa: desenhar a prancha (`board_sprite_comp`) para componentes de sprite (seção Componente no `NodePanel`), instâncias de sprite (`InstancePanel` com aviso de pixels somente leitura) e ícones da árvore no `LayersPanel` no workspace `Sprite Components & Groups · UI Design` (`y3rpn0jkw9`, página `"Design"`).

| # | Precisava | O que aconteceu | Proposta | Pri. |
|---|-----------|-----------------|----------|------|
| 370 | Símbolos geométricos (`⬚`, `▣`) em camadas de texto renderizadas pelo `paprika-render` | O `render_screenshot` avisou que esses glifos não existem na Inter nem nas fontes de fallback e desenhou caixas vazias, enquanto `❖` e `◇` renderizaram normalmente | Documentar glifos garantidos no fallback ou embutir uma fonte mínima de símbolos no `paprika-render` | P3 |

- Bom: `create_workspace` com `page` + `create_nodes` + `render_screenshot` montou a prancha sem alterar o workspace ativo.


## 2026-12-21 · Endurecimento do MCP (`feat/mcp-hardening`, protocolo `2026-07-28`, extensões e lotes)

Resumo das fricções anteriores resolvidas na rodada de endurecimento do MCP (veja a [documentação do MCP](mcp.md) para detalhes completos):

| Ref | Fricção resolvida | O que entrou |
|---|---|---|
| #254 | Lotes de exclusão falhando quando algum id já havia sido removido | `delete_nodes` e a op `delete` em `apply_ops` agora aceitam `ignoreMissing: true` |
| #355 | Instanciar componentes em lote ou por referência de biblioteca | `create_instance` suporta `instances[]` em lote junto de referências de biblioteca |
| #367 | Aviso de apontamentos abertos colado após o JSON quebrando `JSON.parse()` em `content[0].text` | Escritas no documento mantêm `content[0].text` como JSON válido (`openPins` em `structuredContent`) e movem o aviso de apontamentos para um segundo bloco `content` do MCP |
| Superfície e contexto | Payload grande de schemas (87 → 70 ferramentas ativas; 668 KB → 430 KB, instruções 30 KB → 2,5 KB) | 23 ferramentas de ação única consolidadas em ferramentas multi-ação (`edit_path`, `edit_rig`, `manage_library`, `manage_workspace`, `import_markup`, `import_image`, `render_screenshot`, `paint_pixels`, `duplicate_nodes`, `wait_for_events`, `update_nodes`, `apply_ops`), mantendo todos os 47 aliases legados ativos em `tools/call`; descrições recursivas exigidas em schemas aninhados |
| Ergonomia em lote | Criação e ligação em múltiplas etapas exigindo idas e voltas extras | `apply_ops` unificado nas 16 ops canônicas (+ 12 aliases legados) com referências simbólicas `$ref:<nome>`, `dryRun: true`, `mode: "atomic" \| "best_effort"`, `compact: true` (auto-compacto acima de 200 nós criados), `structuredContent.errors` estruturado com dicas de campo e limites uniformes (`1000` / `2000` / `5000`) |
| Protocolo e paginação | Listas truncadas sem cursor, loops de polling por sleep e ferramentas demoradas | Paginação por cursor opaco MCP `2026-07-28` nos métodos de listagem do protocolo + 11 ferramentas de domínio; `wait_for_events` orientado a eventos (sem polling por sleep); extensões MCP **Skills** (`io.modelcontextprotocol/skills`), **Events** (`io.modelcontextprotocol/events`, poll + push SSE) e **Tasks** (`io.modelcontextprotocol/tasks`, janela síncrona de 500 ms + poll) |
