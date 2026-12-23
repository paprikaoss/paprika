[🇺🇸 English](../en-US/architecture.md) | 🇧🇷 Português

# Arquitetura

```
 agente (Claude Code, Cursor…)            humano (navegador)
        │ MCP stdio | Streamable HTTP /mcp        │ WebSocket /ws
        ▼                                         ▼
 ┌──────────────────────── server (paprika) ────────────────┐
 │ MCP (JSON-RPC) ──┐                       ┌── API HTTP + /ws  │
 │                  ▼                       ▼                   │
 │        Store  (internal/core: applyOps + History, SQLite)    │
 └───────────────────────────┬─────────────────────────────────┘
                             ▼
                    paprika.db (SQLite) ── import/export ── design.paprika.json (git)

 ┌──────────────── @paprika/core (TypeScript) ─────────────────┐
 │ schema (zod) · applyOps (transação) · History (undo/redo)    │
 │ nodeStyle → canvas React · renderHTML · exportReact          │
 │ lintDocument · outline/queryNodes      (referência do Go)    │
 └──────────────────────────────────────────────────────────────┘
```

## Decisões

### Modelo de documento e transações

O Paprika guarda cada documento como um mapa plano de nós combinado com arrays `children` nos contêineres (`frame`, `group`, `page`). Assim o agente tem acesso O(1) por id e o renderizador recebe uma árvore explícita. O `parseDocument` valida a integridade: sem órfãos, sem duplicados, `parentId` coerente, páginas só no topo e, havendo alguma página, apenas páginas no topo.

Toda escrita passa por `applyOps`. Canvas, MCP e `POST /api/ops` geram as mesmas operações. A transação roda sobre um clone e só substitui o documento se todas as operações passarem, gerando as operações inversas que alimentam o undo/redo compartilhado.

Campos desconhecidos são rejeitados. O Zod descartaria erros de digitação em silêncio (`colour` em vez de `color`); para agentes, um erro explícito custa menos do que um design errado.

Operações compostas (`group`, `ungroup`, `add_page`) se expandem dentro da transação. O `applyOps` as converte em create, move, update e delete contra o estado atual do documento (`packages/core/src/structure.ts`), para que um canvas ou agente com uma cópia um pouco defasada ainda receba um resultado válido num único passo de desfazer. A caixa de um grupo é derivada: no fim de toda transação, o `fitGroups` ajusta cada grupo aos filhos (do mais fundo para o mais raso) e desloca os filhos para nada se mover na tela. A inversa guarda só posições, e `width`/`height` de grupo são recusados na entrada.

### Motor de estilo e paths compartilhado

O `nodeStyle` gera o CSS usado pelo canvas, pelo HTML do screenshot e pelo export React, então o PNG que o agente confere corresponde ao que o humano vê.

Para nós `path`, o `pathAttrs` cumpre o mesmo papel para os atributos de `<svg>` e `<path>`. O `packages/core/src/path.ts` cuida de parser, normalização e caixa exata de curvas bezier e arcos da mesma forma no servidor, no canvas e nos testes. Um `d` inválido é rejeitado com a posição do caractere.

### Armazenamento, servidor e workspaces

Documentos, tokens e o histórico de undo/redo ficam no SQLite ([ADR 0001](adr/0001-servidor-go-sqlite.md)). Cada mudança é gravada em uma transação antes da resposta, e arquivos `.paprika.json` entram e saem apenas por `paprika import` e `paprika export`.

O MCP sobre HTTP é stateless. O servidor não guarda estado por conexão que possa vazar (`Mcp-Session-Id` carrega apenas o nome do cliente), todo o estado vive no store, e as ferramentas de escrita respondem só depois da gravação. O servidor segue o modelo local primeiro: faz bind em loopback com validação de Host/Origin, com suporte opcional a login do dono, criptografia em repouso, 2FA, tokens por agente com escopo e papéis de time peer-to-peer ([ADR 0018](adr/0018-papeis-no-time.md), [ADR 0021](adr/0021-conta-chaves-backups.md)).

Cada workspace corresponde a um documento, e a página inicial lista todos os documentos do banco do servidor:

- O `Store` mantém um documento ativo. `openWorkspace` troca esse documento no lugar e emite uma mudança com kind `open`, de modo que o WebSocket, a API HTTP e as ferramentas MCP acompanham automaticamente. Canvas e agentes compartilham o workspace ativo de propósito, para que o humano veja o que o agente edita.
- Uma aba do canvas em `/w/<id>` é a exceção. Ela envia `{type:"view", workspaceId}` pelo WebSocket e o servidor roteia o documento, as edições e o desfazer dessa conexão para aquele workspace (`ApplyIn`/`StepIn`, com eventos `OnAside` quando o workspace não está ativo). Abrir uma URL nunca troca o workspace ativo, enquanto conexões sem `view` acompanham o ativo.
- O histórico de undo pertence a cada workspace e fica gravado no SQLite, sobrevivendo às trocas.
- O workspace ativo vale por processo: um `paprika mcp` separado via stdio mantém o seu.

### Componentes e instâncias derivadas

Um componente é um frame com `component: true`. Ele pode declarar `componentProps` (`text`, `boolean`, `variant`) e conter frames ou grupos marcados com `slot`. Uma instância é um frame com `instanceOf`, além de `scale`, `propValues`, `slots` e `overrides` opcionais.

- Os overrides apontam para um id de nó do componente ou para um caminho `instancia/copia`. Nas cópias são aceitos `fill`, `color`, `text`, `src`, `alt`, `visible` e `opacity`; na raiz, `fill`; num caminho de instância aninhada, `propValues` e `slots`.
- Nós dentro de um componente podem usar `bind` para ligar uma prop `text` ao texto, uma prop `boolean` a `visible`, ou um mapa de variantes que omite o nó salvo quando cada par combina (um par pode listar várias opções, e qualquer uma delas conta). No próprio componente, só a variante padrão é desenhada e as outras ficam ocultas no documento. A validação ocorre no fim da transação, permitindo criar um componente e seus filhos com `bind` numa só chamada.
- O preenchimento de um slot clona nós existentes para dentro dele. Instâncias podem ser aninhadas, e ciclos são recusados.

No fim de toda transação, o `syncInstances` (`packages/core/src/component.ts`) valida essas regras e reconstrói os filhos de cada instância a partir do componente. Cada cópia recebe um id determinístico (`copyId`, FNV-1a de instância + id de origem, igual no Go) e um `sourceId`.

As cópias são nós comuns, então renderizadores, exports e lint funcionam sem casos especiais. Como são derivadas, o desfazer nunca as armazena: desfazer a mudança no componente ou na instância e sincronizar de novo basta.

Um `update` numa cópia vira override na instância mais externa, com a chave do caminho juntado; mover, apagar ou adicionar filhos dentro de uma instância é recusado. `detach` transforma a instância em um frame comum com os mesmos ids e remove `bind` das cópias. `detach_tokens` numa instância ou cópia mexe apenas nos overrides que ela possui e informa os campos derivados que pulou.

### Formas e conectores de diagrama

Um nó `shape` (`rect`, `ellipse`, `diamond`, `triangle`, `cylinder`, `parallelogram`, `cloud`, `note`) é uma caixa com texto dentro. O `shapeAttrs` o desenha como um contorno `<svg>` atrás do texto no canvas, nos screenshots, no export React e no export SVG.

Um `connector` guarda apenas as pontas (`from`/`to`: um `nodeId` com lado opcional, ou um `x`/`y` livre nas coordenadas do pai), a rota (`straight`, `elbow`, `rounded` com `radius`, ou `curve` com `control` opcional) e a aparência.

- O `routeConnectors` (`packages/core/src/diagram.ts`) recalcula `x`, `y`, `width`, `height` e `d` no fim de toda transação, depois da sincronização das instâncias. Enviar esses campos na entrada é recusado e, assim como nas cópias de instância, essa geometria derivada não guarda inversa no desfazer.
- As pontas são cortadas no contorno da forma usando só `sqrt` (sem trigonometria), então o port em Go produz os mesmos números.
- Apagar um nó apaga, na mesma operação, os conectores presos a ele (o desfazer traz os dois de volta), e um conector nunca entra na conta da caixa do grupo.
- `draw_diagram` é uma função pura do documento (`diagramOps`). Ela ordena as formas pelo caminho mais longo (ignorando arestas de volta achadas por DFS), centraliza cada camada e devolve operações `create` comuns.
- Conectores `elbow` e `rounded` desviam das caixas de outras formas no mesmo pai com 8px de folga; rotas `straight` e `curve` seguem diretas.
- `relayout: true` aceita ids de formas existentes e devolve operações `update` (`x`/`y` quando informados, senão o `x` atual) para que os conectores sejam recalculados no mesmo passo de desfazer.

### Constraints de redimensionamento

Qualquer nó de cena (exceto página e conector) pode definir `constraints: { horizontal: left|right|center|scale, vertical: top|bottom|center|scale }`. Eixos omitidos assumem `left` e `top`.

No fim da transação, antes de `fitGroups` e `syncInstances`, um frame cuja largura ou altura numérica mudou move ou escala cada filho fora do fluxo (quando o frame não usa layout em linha/coluna, ou quando o filho tem `layoutPositioning: "absolute"`):

- `left` / `top`: mantém a posição da caixa.
- `right` / `bottom`: preserva a margem até a borda oposta.
- `center`: preserva a distância até o centro do pai.
- `scale`: multiplica `x`/`y` e `width`/`height` numéricos pela razão do tamanho do pai. Tamanhos `hug` e `fill` ficam como estão, escalando apenas a posição.

O cálculo usa a caixa gravada e ignora os limites rotacionados. Um frame com tamanho `fill` ou `hug` (em um eixo que também não era numérico antes da transação) reposiciona seus filhos fixados fora do fluxo pela variação do tamanho calculado. O passo compara as caixas do motor de layout antes e depois da transação, então um frame `fill` numa coluna recebe o delta inteiro do ancestral redimensionado e um numa linha recebe sua parte do espaço livre.

A constraint `scale` de um grupo escala as caixas dos descendentes até encontrar um frame aninhado, cujos filhos seguem as próprias constraints. A largura e a altura de uma instância permanecem vinculadas ao componente, então `scale` na instância apenas a move. Assim como a geometria dos conectores, esses ajustes são derivados: desfazer redimensiona o pai e executa o passo de novo. O inspector exibe os dois eixos nesses filhos.

### Importação e exportação SVG

`importSVG` e `importHTML` (`packages/core/src/svgImport.ts`, `htmlImport.ts`, construídos sobre um leitor tolerante em `markup.ts`) são funções puras no core. Elas devolvem árvores `NodeInput` mais `warnings`, e quem chama grava usando ops `create` comuns, então colar passa pela mesma validação e gera um único passo de desfazer.

- `importSVG` transforma `<text>` em nós de texto e expande sprites `<use>`/`<symbol>`; imagens, gradientes, máscaras e `<style>` continuam como avisos.
- `importHTML` é o inverso do `nodeStyle`: o HTML gerado por `renderHTML` (que marca cada elemento com `data-paprika-type`) volta com os mesmos tipos e campos. A função pura lê apenas estilos inline.
- `import_markup` com `format: "html"` e `computed: true` (alias legado `import_html`) resolve regras de `<style>` no parser CSS em Go e grava os estilos correspondentes inline antes de passar o resultado ao `importHTML` (sem precisar de navegador).
- `exportSVG` monta o SVG a partir das caixas calculadas pelo `layout(doc)` do core (layout automático, `hug`/`fill`). O texto quebra em `\n`, e a quebra por glifo continua aproximada. Um `Measure` opcional ainda sobrescreve caixas e linhas para goldens e caminhos legados; o `MEASURE_SCRIPT` permanece para isso.

### Sincronização WebSocket e carregamento por página

#### Snapshots e deltas

Uma conexão `/ws` recebe um snapshot completo `{type:"doc", doc, version, actor, label, kind, canUndo, canRedo}` ao abrir, depois de `view`, quando o servidor troca o workspace ativo ou recarrega do banco, e quando a conexão fica para trás.

Toda outra escrita envia um delta: `{type:"delta", id, version, base, actor, label, kind, canUndo, canRedo, name?, rootIds?, nodes?, tokens?, modes?, tokenMeta?, assets?}`.

- `id` é o workspace e `base` é a versão sobre a qual o delta se aplica (sempre `version - 1`).
- Cada patch de mapa usa `{set?: {chave: valor}, del?: [chave]}`: `nodes.set` traz o novo valor de cada nó alterado ou criado, `nodes.del` lista ids removidos, e `rootIds` e `name` aparecem só quando mudaram.
- Quando a linha de um nó passa de 16 KB e ele já existia com o mesmo tipo, o servidor envia um patch por chave: `nodes.patch: {id: {set?: {caminho: valor}, del?: [caminho]}}`. O caminho pode ser um campo (`"name"`) ou uma chave de um campo objeto (`"cels.3"`), então um traço de pintura envia apenas um cel em vez da camada inteira (PAP-A-123). A retomada após reconexão continua mandando nós inteiros.
- O servidor identifica a mudança enquanto grava a escrita (`writeDocument` já compara o documento anterior e o novo linha a linha), evitando uma passada extra pelo documento. Quando a mudança não cabe nesse formato (um mapa que aparece ou some, ordem de chaves inesperada, `open`, `reload` ou importação), o evento sai sem delta e o servidor manda um snapshot.

#### Fila de saída e sincronização no cliente

A fila por conexão (`wsoutbox.go`) nunca junta nem descarta deltas; eles esperam em ordem atrás do slot do documento. Um snapshot no slot substitui os deltas pendentes até a sua versão, e os deltas posteriores se aplicam por cima. Quando mais de 256 deltas ou 2 MiB acumulam para uma conexão, ou quando um delta deixaria um buraco, a fila vira um snapshot novo para manter a conexão aberta.

O canvas só aplica um delta quando `base` coincide com a versão aplicada e o workspace é o mesmo; caso contrário, reenvia `view` para receber um snapshot (`apps/web/src/data/live/doc-delta.ts`, `live-store.ts`). Aplicar um delta copia o mapa `nodes` preservando a identidade de cada nó intocado, e os ids alterados e criados vêm direto da mensagem sem serializar nada para descobri-los. Clientes que entendem apenas `doc` precisam enviar `view` depois de cada `delta` para continuar sincronizados; o canvas, os helpers de e2e e a suíte de performance entendem os dois.

#### Carregamento por página

Uma aba que envia `{type:"hello", pages:true}` antes do `view` abre uma página por vez ([ADR 0008](adr/0008-snapshot-por-pagina.md), `pageview.go`):

- `view` aceita `pageId`. O snapshot inclui todos os nós de página como stubs (com seus `children`), a subárvore de cada página carregada, o fecho recursivo do que ela referencia (`instanceOf`, cada id em `sourceId`, `slots`, pontas de conector e os ancestrais de cada máster), apenas os assets usados por esses nós e `partial: {loaded}`.
- `{type:"page", pageId | nodeId}` carrega outra página (ou a página de um nó) e responde com `{type:"nodes", id, version, pageId, loaded, nodes, assets?}` mais um ack com `pageId`. A aba mescla os nós sem alterar a versão.
- Os deltas para uma conexão por página são filtrados pelo fecho que ela guarda: um nó que entra chega em `nodes.set` com sua subárvore, um que sai vai em `nodes.del`, e `loaded` é enviado quando uma página carregada é excluída.
- A presença carrega `pages` (a página de cada nó) para que a aba acompanhe um agente até uma página ainda não carregada.
- Clientes sem essa capacidade, MCP, API HTTP, export e sincronização de time continuam operando com o documento inteiro.

### Presença de agentes

A presença de agentes é implícita e efêmera. O agente nunca chama uma ferramenta de presença: toda chamada MCP que chega ao handler reporta `{agent, actor, tool, nodes}` ao `PresenceHub` do store (`server/internal/server/presence.go`), e o `/ws` difunde `{type: "presence", agent, actor, tool, nodes, idle}`.

- `nodes` contém os ids criados pela chamada ou, se nenhum foi criado, os ids existentes citados nos argumentos.
- `agent` é um hash do `Mcp-Session-Id` do HTTP (duas sessões do mesmo cliente aparecem como dois agentes) ou o ator no stdio.
- A presença nunca toca o documento, o histórico nem o disco. Ao conectar, o canvas recebe logo após o documento a última presença de cada agente nos últimos 2 minutos.
- O canvas mede os nós no DOM (mantendo layout automático e `hug` precisos) e desenha cursor, contorno e lista (`apps/web/src/components/frontends/canvas/overlays/agent-cursors.tsx`).
- Nós criados por agentes aparecem de imediato no documento com o estilo completo. O cliente anima apenas o contorno do agente pelos ids criados (`BuildReplay` em `agents.ts`, um passeio por ator, no máximo cerca de 2 s por escrita, desativado com `prefers-reduced-motion`).

### Camada de dados e atalhos do app web

O `apps/web` acessa o servidor apenas por `src/data/`:

- `data/api.ts` é a entrada HTTP e lança erros como `ApiError`. Uma resposta 200 que não seja JSON (como `GET /api/team` sem `--team`) é tratada como inválida pelo `api()`. Já `fetchTeamStatus` não passa pelo `api()` e devolve `null` para 200 não-JSON, recusa ou falha de rede, o que o editor lê como "sem time".
- `data/live/` é o cliente `/ws` sem React: `socket.ts` gerencia conexão, recuo de reconexão (1 s, 2 s e depois 5 s) e requisições por `reqId`; `doc-delta.ts` aplica deltas com copy-on-write; `live-store.ts` guarda o estado, junta os quadros de um frame de renderização numa única atualização e ressincroniza com `view` quando um `base` não bate ou um ack anuncia uma versão que nunca chega.
- `LiveProvider` cria um cliente por app. Os contêineres leem o estado com `useLive(seletor)` e escrevem com `useLiveActions().apply(ops, label)`, uma promise resolvida pelo `ack` ou `error` do seu `reqId`. Nada é aplicado de forma otimista.

As camadas acima se apoiam nisso: `adapters/` reúne funções puras de formatos do servidor para props dos frontends, e `editor/` e `overview/` guardam os contêineres (cada região do editor fica dentro de um `RegionProfiler`, ver `src/perf`). O `src/test/architecture.ts` mantém chamadas de rede (inclusive qualquer caminho `/api` escrito em string), stores e sockets (mesmo dentro de um objeto literal ou função chamada ali mesmo) fora das outras camadas, e mantém os adaptadores livres de armazenamento, hooks, módulos `lib` impuros e estado mutável de módulo (`let`).

Os atalhos de teclado se dividem em dois escopos (`editor/shortcuts.ts`, `KeyScope`):

- Teclas de seleção (Delete, Backspace, Ctrl+A/G/D, setas, letras de ferramenta e a parte de seleção do Esc) só valem com o foco na página, no palco, na árvore de camadas ou na barra de ferramentas do palco.
- Teclas do app (desfazer, histórico, importar, exportar, apontamentos) valem em todo o editor, exceto dentro de diálogo, menu ou campo de texto.

A integração adicionou duas mudanças compatíveis aos contratos dos frontends: `history-step.time` e `ActivityEntry.time` do `properties-panel` aceitam um `ReactNode` (texto continua valendo), e a barra lateral do overview ganhou um campo inline de novo projeto.

## Servidor e core

O `server/` é o único servidor; o servidor TypeScript do qual ele foi portado foi removido. O `server/internal/core` é um port em Go do `@paprika/core`, que roda no canvas e segue como referência. Fixtures geradas a partir do core TypeScript (`pnpm go:golden`) travam o port Go byte a byte.

O contrato MCP (definições das ferramentas e instruções) fica em `server/contract/mcp.json` e é servido como está. O `packages/e2e` testa o binário por fora em MCP, HTTP, WebSocket e canvas.

### Camada HTTP

O `StartHTTP` monta o canvas, `/api/*`, as rotas de time, `/ws` e o Streamable HTTP `/mcp` no [Gin](https://gin-gonic.com/) (`gin.New()`, modo release, proxies confiáveis desligados). A recuperação de panic e a checagem de Host/Origin (`AllowedRequest`) rodam como middleware antes de toda rota, inclusive 404.

O `/ws` usa `github.com/coder/websocket` dentro de um handler Gin, e `team.Service.Routes` recebe um router Gin. O protocolo MCP (`MCP.Handle`, ferramentas, schemas) e o stdio (`ServeStdio`) ficam fora do Gin.

## Limitações conhecidas

### Processos e presença

- Dois processos no mesmo banco (`serve` + `mcp`) enxergam as gravações um do outro em ~300 ms, mas cada um mantém seu próprio workspace ativo. Para usar MCP e canvas juntos, prefira `paprika serve` com MCP via HTTP.
- A presença do agente chega apenas aos canvas do mesmo processo. Um `paprika mcp` (stdio) cuja porta estava ocupada roda sem canvas, então o cursor dele não aparece no canvas do `paprika serve`. Use MCP via HTTP para ser visto.
- O texto de ajuda da CLI está em português do Brasil; o guia para agentes e as mensagens do MCP estão em inglês.

### Canvas, layout e estilo

- Operações booleanas entre paths só existem como ferramenta MCP (`combine_paths`); o canvas não tem menu para elas. Os pontos de um path existente podem ser editados no canvas (duplo clique no path selecionado) ou com `edit_path`.
- Arrastar no canvas só move nós em pais sem layout automático (em row/column a ordem vem do layout).
- Grupos não têm rotação própria (gire os filhos), e filhos com tamanho `hug`/`fill` contam como um ponto no ajuste da caixa. Nós dentro de um frame row/column não podem ser agrupados porque a posição vem do fluxo.
- `layout()` segue o `flex-wrap` como o `nodeStyle` o emite: os itens ficam numa linha enquanto cabem (`fill` conta como largura 0), cada linha tem a altura do seu item mais alto e as linhas dividem por igual o espaço de sobra no eixo cruzado (`align-content` fica no padrão do CSS), `justify` e `align` valem por linha, e um único `gap` define o espaçamento entre colunas e entre linhas. Uma row com largura `hug` nunca quebra (`max-content` do CSS), então um frame com `wrap` precisa de largura fixa ou de `fill` dentro de um pai que tenha. Encolhimento flex e alinhamento por linha de base não são modelados.
- `scale` não escala um `fontSize` que é token.
- O lint de contraste ignora gradientes e imagens de fundo.

### Importação, exportação e fontes

- O import de SVG ignora texto, imagens, gradientes/padrões (viram cinza), máscaras, clip paths e CSS de `<style>`.
- O import de HTML lê apenas `style=""` inline (sem classes nem folhas de estilo).
- O export SVG deixa de fora strings de gradiente CSS e imagens de fundo, e emite valores estruturados de `gradient` como gradiente SVG (linear e radial) ou `foreignObject` (cônico).
- No export SVG, sombras de frames, retângulos, elipses e imagens viram box-shadow do CSS (com spread e sombra interna, recortadas como no navegador). Nós com `filter` ficam dentro de um filtro SVG, e `backdropFilter` é pintado como uma cópia filtrada do que está atrás do nó recortada na caixa dele. Paths e shapes de diagrama ficam no `feDropShadow` sem spread nem sombra interna (com aviso). O export usa `layout(doc)` sem Chromium headless, então a quebra de texto por glifo é aproximada.
- Todo `fontFamily` sem família genérica (`serif`, `sans-serif`, `monospace`, ...) recebe uma no `nodeStyle` (`sans-serif`, a menos que o nome pareça serifado ou mono), evitando que uma fonte ausente caia na serifa padrão do navegador. A `Inter` embutida no export também é servida pelo servidor Go (`/fonts/inter.css`, `/fonts/Inter-*.ttf`) e injetada nos screenshots, então `Inter` fica igual no canvas e no `render_screenshot` (nos formatos PNG, JPEG, WebP, AVIF, PDF e SVG). As demais famílias são desenhadas pelo `paprika-render` com arquivos baixados do Google Fonts no primeiro uso ou lidos de pastas locais ([ADR 0016](adr/0016-texto-no-servidor-alem-da-inter.md), [Docker](docker.md)); no canvas elas ainda dependem das fontes disponíveis no navegador.

## Registros de decisão

| ADR | Status | Resumo |
| --- | --- | --- |
| [ADR 0001: Servidor em Go com SQLite](adr/0001-servidor-go-sqlite.md) | Aceito | Servidor único em Go com SQLite. |
| [ADR 0002: Renderizador do canvas em Rust/WASM (WebGPU com fallback para CPU)](adr/0002-renderizador-canvas-rust-wasm.md) | Aceito | Renderizador híbrido opcional; o DOM continua padrão. |
| [ADR 0003: Tailwind CSS na interface do app do canvas](adr/0003-tailwind-css.md) | Aceito (emendado pelo ADR 0009) | Tailwind v4 sem Preflight para o CSS do app nunca alterar a renderização do documento. O ADR 0009 liga o Preflight no `apps/web` e protege o documento no mundo do canvas. |
| [ADR 0004: Sincronização P2P de time (Iroh, Loro, sidecar em Rust)](adr/0004-sincronizacao-p2p-de-time.md) | Aceito | Protocolo de sincronização P2P descrito em [sincronizacao-time.md](sincronizacao-time.md). |
| [ADR 0005: Componentes shadcn sobre o tema fechado do Paprika](adr/0005-shadcn-ui.md) | Substituído pelo ADR 0009 | Emendava o ADR 0003 com componentes copiados e tokens semânticos `ui-*`, ainda sem Preflight. Descrevia o `web-legacy`, substituído pelo `apps/web` sem shadcn. |
| [ADR 0006: Astro (estático) para o site](adr/0006-site-astro.md) | Aceito | O `apps/site` monta a landing page a partir de um documento do Paprika e cada página das docs a partir do Markdown em `docs/`, com busca, sidebar em grupos e temas claro e escuro. |
| [ADR 0007: Bibliotecas de componentes](adr/0007-bibliotecas-de-componentes.md) | Aceito (2026-12-03), implementado (PAP-A-145..149) | Bibliotecas são documentos `kind: "library"` listados em Bibliotecas no overview e carregados pelos workspaces como cópias vinculadas somente leitura. Mudanças chegam por versões publicadas; links **Abrir na biblioteca** e **Voltar para <workspace>** ligam os dois. |
| [ADR 0008: Abrir o workspace uma página por vez](adr/0008-snapshot-por-pagina.md) | Aceito, implementado (PAP-A-071) | O snapshot de abertura leva a página aberta e os másters usados; as outras páginas carregam sob demanda como extensão aditiva do `/ws`. |
| [ADR 0009: O app web sobre TanStack Start e UI SDK](adr/0009-app-web-tanstack-ui-sdk.md) | Aceito | `apps/web` como SPA TanStack Start servida pelo servidor Go, dados só por `src/data/`, stores TanStack por instância, UI SDK headless nos tokens da marca (sem shadcn), Tailwind com Preflight, i18next. |
| [ADR 0010: Qualquer forma pode ter filhos por meio do contorno do frame](adr/0010-contorno-do-frame.md) | Aceito, implementado (PAP-A-069) | Só frames, grupos e páginas mantêm `children`. O frame ganha um `contour` (`rect`, `ellipse` ou `path`) que pinta e recorta, com limite único de 64 níveis de aninhamento. |
| [ADR 0011: Layout em grid nos frames](adr/0011-layout-em-grid.md) | Aceito (2026-11-30), implementado (etapas 1 a 3) | `layout.mode: "grid"` com trilhas de coluna e de linha (px, `fr`, `hug`), `gridColumn`/`gridRow` com span nos filhos e um motor de grid em cada core conferido contra o Chromium. |
| [ADR 0012: Renderização no servidor sem Chromium](adr/0012-render-no-servidor-sem-chromium.md) | Aceito (2026-11-30, opção C) para o PAP-A-089 | O renderizador Rust pinta no servidor como sidecar nativo (`paprika-render`), com medição de texto real nos cores e portão de paridade 0,99 antes de o Chrome sair da imagem. |
| [ADR 0013: Nós de sprite para pixel art](adr/0013-nos-de-sprite.md) | Aceito (2026-12-02, opção D), implementado (PAP-A-110..115) | Nó `sprite` com filhos `sprite_layer` que guardam cels em RLE, ops `paint` e `sprite_frames`, e um único `spriteRaster` que alimenta a display list como imagem pixelada. |
| [ADR 0014: Migrações do SQLite com goose](adr/0014-migracoes-sqlite-goose.md) | Aceito (2026-12-02), implementado | Migrações versionadas embutidas no binário (SQL ou Go), trava entre processos no SQLite, backup com `VACUUM INTO` no lugar de migrações de descida, e recusa ao abrir banco mais novo. |
| [ADR 0015: Controle de acesso, criptografia em repouso e backups criptografados](adr/0015-acesso-criptografia-backups.md) | Aceito (2026-12-02), implementado pelo ADR 0021 (PAP-A-178..189) | Modelo de ameaça e ordem recomendada para login, tokens por agente, keystore embrulhado pela senha, SQLite cifrado e backups cifrados com age. |
| [ADR 0016: Texto no servidor além da Inter: fontes sob demanda, shaping em Go](adr/0016-texto-no-servidor-alem-da-inter.md) | Aceito (2026-12-03), implementado (PAP-A-122) | O `paprika-render` desenha qualquer família do Google Fonts e as principais escritas, buscando e guardando fontes em cache sob demanda (mais pastas locais e cadeia de fallback Noto), com shaping em Go via `go-text/typesetting` e carga única por fonte no sidecar. |
| [ADR 0017: App desktop com Tauri](adr/0017-app-desktop-tauri.md) | Aceito (2026-12-05), implementado (PAP-A-136..140, 161, 189) | Shell Tauri 2 rodando o servidor Go, o `paprika-render` e o `paprika-sync` como sidecars com login ligado, menu nativo do SO, canais Stable/Beta, backups versionados pré-atualização e rollback automático na inicialização (assinatura macOS/Windows pendente). |
| [ADR 0018: Papéis no time](adr/0018-papeis-no-time.md) | Aceito (2026-12-03), implementado (item M) | Opção B: admin, editor, comentarista e leitor, impostos por todo par ao aceitar um envelope. Só admins convidam; o fundador pode passar a fundação e sair e exibe a etiqueta Fundador. Concessões de papel assinadas ficam no arquivo do time, pinos em documento próprio, no formato `paprika-team/2`. |
| [ADR 0019: Um design system por workspace](adr/0019-design-system-no-workspace.md) | Aceito (2026-12-03, opção A), implementado (PAP-A-142..144) | Campo `designSystem` com regras e grupos, página virtual desenhada pelo app, ferramenta `get_design_system` e checagens de lint a partir das regras. |
| [ADR 0020: Comunidade e federação](adr/0020-comunidade-e-federacao.md) | Aceito (2026-12-06) | Pacote `.paprika-lib` assinado por versão publicada de biblioteca, ActivityPub num listener opt-in que só serve rotas de federação, Explorar por gossip no `paprika-sync` e tickets Iroh para quem publica sem endereço público. Pacotes assinados, confiança, listener de federação, seguir e receber feitos (PAP-A-167..170, [federação](federacao.md)); nó de gossip, busca e listas de bloqueio do Explorar feitos (PAP-A-171..172, [explorar](explorar.md)). |
| [ADR 0021: Conta, chaves e backups](adr/0021-conta-chaves-backups.md) | Aceito (2026-12-10), implementado (PAP-A-178..189) | Parte do ADR 0015: a senha ou um código de recuperação restaura o backup (a chave do backup vai embrulhada no arquivo), um perfil por instância, chaveiro do SO opt-in só no app desktop, escopo dos tokens por agente limitado ao papel do membro e toda chave privada no keystore. |
| [ADR 0022: Rigging e esqueleto de pixel art](adr/0022-rigging-de-sprites.md) | Aceito (2026-12-04), implementado | Ossos e poses nos sprites (`edit_rig` com ações `set`/`pose`/`bake`/`interpolate`, e aliases legados `set_rig`, `pose_rig`, `bake_rig`, `interpolate_rig`). |
| [ADR 0023: Suíte de animação de pixel art](adr/0023-suite-animacao-sprites.md) | Aceito (2026-12-04), implementado | Onion skin, verificação em filmstrip e presets de engine para os exports de sprite. |
| [ADR 0024: Kit determinístico de animação de pixel art](adr/0024-kit-animacao-pixel-art.md) | Aceito (2026-12-06), implementado (PAP-A-190..195) | Cinco fatias nos cores e no MCP; os gestos no canvas ficam para depois. |
| [ADR 0025: Chat no canvas](adr/0025-chat-no-canvas.md) | Aceito (2026-12-14, opção B), implementado (PAP-A-157..159) | Canal dedicado `chat_messages` por workspace (separado de pins), ferramentas MCP `post_chat`/`read_chat`/`wait_for_events` (alias legado `wait_for_chat`), `/api/chat` + frames `/ws` ao vivo e dock flutuante recolhível no canvas. |
| [ADR 0026: Renderizador de canvas em GPU nativa no shell desktop Linux](adr/0026-canvas-gpu-nativo-desktop-linux.md) | Aceito (2026-12-18, opção A, ativo por padrão) | Backend Linux `wgpu`/Vulkan ativo por padrão no shell Tauri com `vello::Scene` em cache, readback por IPC binário, resize+blit atômico via 2D em software `putImageData` no `<canvas>` (evitando promoção por sobreposição de texto DOM com zoom no WebKitGTK; 1,28 ms p95 em 1080p na RTX 5090, 4,16 ms na AMD RADV iGPU), opções Vulkan/WebGPU condicionais por ambiente e fallback automático para `vello_cpu`. |
| [ADR 0027: Adotar o SDK oficial de MCP em Go (`modelcontextprotocol/go-sdk`) para o transporte MCP](adr/0027-mcp-go-sdk.md) | Aceito (2026-12-18), implementado | Substitui o framing MCP HTTP/stdio próprio pelo `github.com/modelcontextprotocol/go-sdk` (`StreamableHTTPHandler` + `IOTransport`) sobre um `*mcp.Server` compartilhado, mantendo `server/contract/mcp.json`, `internal/zod`, `internal/jsonv`, aliases legados ocultos e presença/re-init via `Mcp-Session-Id`. |
| [ADR 0028: v2.0 sem feature flags e configuração pela interface](adr/0028-v2-sem-feature-flags.md) | Aceito (2026-12-18), implementado | Remove feature flags de produto e aliases legados da v1.x: login do dono e criptografia em repouso (SQLite Adiantum) passam a ser sempre ativos, Explorar/Federação/Web Fonts/Atualizações são configurados 100% em Configurações com hot-reload ao vivo, e o renderizador do canvas usa Automático (`Vulkan Linux → WebGPU → DOM`) com Modo de compatibilidade (DOM). |
