# Usando o canvas

Tudo o que você pode fazer à mão no navegador: workspaces, ferramentas, atalhos, diagramas e como os agentes aparecem no canvas. Voltar ao [README](README.md).

English: [../canvas.md](../en-US/canvas.md).

## Workspaces e ferramentas

### Workspaces

Abrir `http://127.0.0.1:4777` carrega a página de workspaces. Cada workspace é um documento no banco de dados, e o logo do Paprika no cabeçalho do canvas volta para essa tela.

Na grade de workspaces:

- Clique num card (ou foque-o e tecle `Enter`) para abrir o canvas em `/w/<id>`. Para selecionar cards sem abri-los, use o botão **Selecionar** do card (ele aparece ao passar o mouse ou focar) ou segure `Ctrl`/`Cmd`/`Shift` ao clicar.
- Foque um card e tecle `F2` para renomeá-lo no lugar; `Enter` confirma e `Escape` cancela.
- Clique no botão de imagem, ou solte uma imagem no card, para definir a capa. Cards sem capa mostram a primeira letra do nome.
- Clique na lixeira (ou tecle `Delete`) para excluir o workspace após a confirmação.

O servidor mantém um único workspace ativo, compartilhado pela página de workspaces e pelos agentes MCP. Escolher um card na página de workspaces ou chamar `open_workspace` troca o ativo para todos.

Abrir `/w/<id>` direto (por link, reload ou nova aba) só visualiza aquele workspace nessa aba. A aba aponta o WebSocket para ele (`{"type":"view","workspaceId"}`), envia as edições e o desfazer para lá e mantém o workspace ativo do servidor inalterado. Se um agente trocar o workspace ativo, as abas abertas no canvas ficam onde estão, enquanto a página de workspaces acompanha a mudança.

#### Transição de abertura

Abrir um workspace pela página de workspaces (desenho `"App · nova interface"`, página `"2 · Editor"`, `"Transição da home para o canvas"`) usa a View Transitions API e pede o documento ao servidor antes de sair da página.

- Se o documento chegar em até 300 ms, o card se transforma direto no canvas em 250 ms e o padrão da marca nem aparece.
- Se demorar mais, o padrão da marca (guia, página 10: o símbolo metade em cor e metade monocromo, com o lockup numa placa sólida) entra em fade-in de 300 ms, alterna cor e monocromo a cada 300 ms por no mínimo um ciclo completo e sai em fade-out de 250 ms enquanto o canvas cresce a partir do card.
- Com `prefers-reduced-motion`, a transição usa apenas um fade de 150 ms, sem padrão.
- Navegadores sem View Transitions abrem o canvas direto no estado `"Abrindo workspace…"`. Se o documento não chegar depois de 5 s, a rota do canvas assume com esse mesmo estado.

#### Rotas HTTP de workspaces

| Rota | Comportamento |
| --- | --- |
| `GET /api/workspaces` | Lista os workspaces (inclui `error` quando um documento armazenado falha na validação). |
| `POST /api/workspaces` | Cria um workspace (`{ "name", "folderId"? }`). |
| `POST /api/workspaces/import` | Cria um workspace atomicamente a partir de um `.paprika.json` (`document`), `.svg` (`svg`) ou `.html` (`html`), com `name` e `folderId` opcionais (valida antes de gravar para nunca deixar um workspace órfão em caso de erro). |
| `POST /api/workspaces/<id>/open` | Define o workspace ativo. |
| `PATCH /api/workspaces/<id>` | Renomeia um workspace (`{ "name" }`). |
| `DELETE /api/workspaces/<id>` | Exclui um workspace (responde `409` se for o único). |
| `GET`/`PUT`/`DELETE /api/workspaces/<id>/cover` | Lê, define ou remove a capa. O `PUT` recebe PNG, JPEG, WebP ou GIF cru de até 2 MiB; SVG é recusado. |
| `GET /api/workspaces/<id>/raw` | Baixa o JSON bruto armazenado no banco para recuperação mesmo quando o workspace falha na validação (`404` id desconhecido). |
| `GET /api/screenshot` | Renderiza um PNG do workspace ativo (ou `?workspaceId=<id>` sem trocar o workspace ativo; `404` id desconhecido, `422` documento inválido). |
| `GET /api/svg` | Exporta o SVG do workspace ativo (ou `?workspaceId=<id>` sem trocar o workspace ativo; `404` id desconhecido, `422` documento inválido). |

### Bibliotecas de componentes

As bibliotecas de componentes ([ADR 0007](adr/0007-bibliotecas-de-componentes.md)) têm entrada própria na barra lateral da página de workspaces. Cada card mostra a versão publicada, quantos componentes compartilhados tem e quantos workspaces a carregam. Clique em **Nova biblioteca** para criar uma e abri-la no canvas.

Pelo menu do card você pode abrir, renomear (`F2`), favoritar ou remover favorito (também pelo botão de estrela no card), definir ou remover a capa, arquivar ou excluir a biblioteca. Bibliotecas favoritadas aparecem em **Favoritos** junto com os workspaces favoritados (somadas no contador da barra lateral), podem ser filtradas diretamente na aba **Bibliotecas** (`Todos` / `Favoritos`) e aparecem primeiro com estrela no diálogo **Carregar biblioteca**. Uma biblioteca carregada por algum workspace não pode ser excluída (**Excluir (usada em N)** fica desabilitado e o servidor responde `409`), mas pode ser arquivada. Bibliotecas arquivadas aparecem em **Arquivados**, contadas junto com os workspaces arquivados, e **Restaurar** as traz de volta.

Para transformar páginas existentes numa biblioteca, abra o menu de uma página no painel **Páginas** e escolha **Mover para biblioteca nova…**. O diálogo sugere o nome da página, permite marcar outras páginas (mostrando quantos componentes cada uma tem, já que uma seleção sem componentes não pode ser movida) e transfere tudo. Um toast confirma que a biblioteca está carregada no workspace atual e traz a ação **Abrir biblioteca**.

#### Editar e publicar uma biblioteca

A biblioteca abre no canvas como um workspace, com **Bibliotecas** no início do caminho, o selo **Biblioteca**, a contagem de mudanças desde a última versão e o botão **Publicar versão**. Sem nada selecionado, o painel de propriedades se chama **Biblioteca**, e cada frame-componente mostra o rótulo **Compartilhado** ou **Oculto (rascunho)** (`libraryHidden`).

Ao clicar em **Publicar versão**, o diálogo lista os componentes adicionados, alterados e removidos, além dos tokens e regras que mudaram. Você pode escrever notas da versão (até 500 caracteres) e publicar uma versão imutável.

#### Carregar bibliotecas e usar instâncias

No fim do painel esquerdo, a seção **Bibliotecas** lista os componentes das bibliotecas carregadas (na versão em uso no workspace) e os componentes locais, com busca. Um clique insere uma instância na página em vista e a seleciona; arrastar uma linha para o canvas solta a instância sob o ponteiro (entrando no frame abaixo, como ao soltar um arquivo). A página de sistema que guarda as cópias vinculadas (**Libraries**) fica oculta da lista de páginas.

Clique em **+** (ou em **Carregar biblioteca…** quando nenhuma estiver carregada) para escolher entre as bibliotecas publicadas. Quando os tokens da biblioteca batem com os do workspace, o Paprika pergunta uma vez se deve prefixá-los com o nome da biblioteca ou manter os valores do workspace, e reaplica essa escolha nas cópias e atualizações seguintes.

Uma instância de componente de biblioteca mostra **De: <biblioteca> vN** no painel de propriedades, junto com **Abrir na biblioteca**. Clicar com o botão direito numa instância (ou num nó da cópia vinculada), no canvas ou no painel Camadas, também mostra **Abrir na biblioteca**. A ação abre `/w/<biblioteca>?node=<componente>&from=<workspace>&fromPage=…&fromNode=…`, onde a barra **Voltar para <workspace>** abaixo do cabeçalho devolve você à página e à seleção anteriores (o botão Voltar do navegador faz o mesmo).

Cópias vinculadas são somente leitura. O painel de propriedades delas não tem campos editáveis, e qualquer tentativa de escrita é recusada com um aviso (**Não dá para editar "Botão" aqui · Vem de Marca**) com atalho para abrir a biblioteca.

#### Atualizar bibliotecas carregadas

Quando uma biblioteca carregada recebe uma versão publicada mais nova, o grupo dela na seção **Bibliotecas** exibe **vN disponível**. O diálogo mostra o que mudou nos componentes usados ali, quantas instâncias eles têm, os componentes novos, os tokens alterados, as notas da versão e os overrides que seriam perdidos.

Clique em **Atualizar** para aplicar tudo num único passo de desfazer, ou em **Pular esta versão** para manter a versão atual até a próxima publicação. A página **Design system** também lista todas as bibliotecas carregadas com link para abri-las.

#### Rotas HTTP de bibliotecas

Renomear, gerenciar capa, arquivar, abrir e excluir bibliotecas usam as rotas `/api/workspaces/<id>`. Rotas específicas de bibliotecas:

| Rota | Comportamento |
| --- | --- |
| `GET /api/libraries` | Lista bibliotecas. `?workspaceId=` preenche `loaded` e `loadedVersion` para esse workspace; `?includeArchived=1` inclui arquivadas. |
| `POST /api/libraries` | Cria biblioteca (`{ "name", "description"?, "fromWorkspace"?, "pages"? }`). Com `fromWorkspace` e `pages`, move essas páginas como `create_library` e responde `422` se alguma não puder ir. |
| `GET /api/libraries/<id>/publish` | Mostra a prévia das mudanças desde a última versão. |
| `POST /api/libraries/<id>/publish` | Publica uma versão (`{ "notes"? }`). Responde `409` se nada mudou ou se nenhum componente é compartilhado. |
| `POST` / `DELETE /api/libraries/<id>/favorite` | Alterna o marcador local de favorito da biblioteca (`POST` aceita `{ "favorited": boolean }` opcional, padrão `true`; `DELETE` define `false`) e retorna `{ "library": LibraryInfo }`. Responde `400` para ID de workspace e `404` se inexistente. |
| `GET /api/libraries/<id>/load?workspaceId=` | Mostra a prévia do carregamento, incluindo conflitos de tokens. |
| `POST /api/libraries/<id>/load` | Carrega a biblioteca (`{ "workspaceId", "onConflict"? }`). |
| `GET /api/components?workspaceId=&q=` | Busca componentes locais e de bibliotecas carregadas. |
| `POST /api/workspaces/<id>/instances` | Insere uma instância (`{ "componentId", "libraryId"?, "parentId"?, "x"?, "y"? }`), igual a `create_instance`. |
| `GET /api/workspaces/<id>/library-updates` | Lista cada biblioteca carregada com `current`, `latest`, `available`, `summary`, `affected`, `notes` e `lostOverrides`. |
| `POST /api/workspaces/<id>/library-updates/<libraryId>` | Atualiza ou pula uma versão (`{ "version"?, "skip"? }`), igual a `manage_library {action: "update"}`. Responde `409` se não estiver carregada, nunca tiver sido publicada ou já estiver nessa versão. |

### Navegação, páginas e interface do workspace

Role para fazer pan e segure `Ctrl` enquanto rola para dar zoom. Você também pode segurar `Espaço` e arrastar para mover o canvas (o cursor vira uma mão). Segurar `Enter` e arrastar faz o mesmo, exceto quando a seleção tem filhos, caso em que `Enter` seleciona os filhos em vez de armar o pan.

#### Páginas, renomeação e idioma

Use o painel "Pages" / "Páginas" à esquerda para alternar entre páginas. Clique em `+` para criar uma página (o primeiro `+` transforma o canvas atual em "Page 1" / "Página 1" no idioma ativo da UI), dê duplo clique (ou pressione `F2`) para renomear, arraste uma página — ou use `Alt+↑`/`Alt+↓` com a página focada ou **Mover para cima** / **Mover para baixo** no menu de contexto — para reordenar páginas em um passo de desfazer (mantendo **Design system** fixo acima das páginas normais e pausando a reordenação durante busca ativa), e clique em `×` para apagar (dá para desfazer).

Dê duplo clique numa camada do painel "Camadas" ou no título de um frame no canvas para renomear no lugar. Tecle `Enter` ou clique fora para confirmar, ou `Esc` para cancelar; cada renomeação é um passo de desfazer. Cópias de instância herdam o nome do componente.

O seletor de idioma na barra superior escolhe entre inglês e português brasileiro (usando o idioma do navegador na primeira visita) e guarda a preferência no `localStorage` em `paprika.locale`.

#### Ancoragem da toolbar

Arraste a alça da barra flutuante até a borda esquerda, superior, direita ou inferior do canvas, ou escolha o lado no menu `⋯` da barra. Nas laterais, as ferramentas ficam na vertical, e a posição fica salva neste navegador em `paprika.toolbar.dock`. Quando um painel lateral está recolhido no botão flutuante, esse botão se afasta da toolbar para não haver sobreposição.

#### Seções dos painéis e divisores

Nos painéis esquerdo (Páginas, Camadas) e direito (seções do workspace e do nó selecionado), recolher uma seção move o cabeçalho dela para baixo das seções abertas, mantendo a ordem entre as recolhidas (PAP-A-119). As seções abertas ocupam o espaço livre, e abrir a seção de novo devolve-a ao lugar original. O foco do teclado acompanha o cabeçalho que se moveu; a troca desliza em 200 ms, ou acontece na hora quando o movimento reduzido está ativo.

A linha entre duas seções abertas é um divisor redimensionável (PAP-A-120). Arraste para definir a altura da seção de cima, do mínimo de cabeçalho com duas linhas (92 px) até o fim do painel na tela. As seções de baixo cedem altura até o mínimo delas antes de serem empurradas, e qualquer seção maior que a altura definida rola por dentro. Seções recolhidas não têm divisor embaixo.

Com o divisor em foco no teclado:

- Setas para cima e para baixo movem 8 px (`Shift` move 40 px).
- `Home` e `End` levam à altura mínima e à máxima.
- `Enter` ou duplo clique restauram a altura do conteúdo.

As alturas ficam salvas por seção no navegador, junto com o estado aberto ou recolhido.

### Atalhos de teclado

| Atalho | Ação |
| --- | --- |
| `V` | Selecionar |
| `I` | Comentar / apontar para a IA (pinos) |
| `F` | Frame |
| `R` | Retângulo |
| `O` | Elipse |
| `T` | Texto |
| `P` | Caneta: clique cria vértice reto, clicar e arrastar cria alças bezier, clicar no primeiro vértice fecha, `Enter`/`Esc`/duplo clique terminam um traço aberto, `Backspace` remove o último vértice |
| `Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z` | Desfazer / refazer só os seus passos |
| `Ctrl+H` | Abrir painel Histórico |
| `Ctrl+D` | Duplicar seleção |
| `Delete` | Excluir seleção |
| Setas (`Shift` = 10 px) | Mover seleção |
| `Esc` | Subir para o pai |
| `Enter` | Selecionar filhos diretos (ou armar pan se não houver filhos) |
| `Ctrl/Cmd+K` ou `Ctrl/Cmd+F` | Buscar em páginas e camadas |
| `Shift+C` | Abrir ou recolher o chat no canvas |
| `Shift+P` | Abrir o modo Apresentar / Demo para fluxos interativos |
| `Shift+A` | Abrir ou recolher a timeline de animação |
| `Tab` / `Shift+Tab` | Ciclar entre irmãos |

Use o botão **Teclado** no cabeçalho do editor para ligar ou desligar os **Atalhos de tecla única** (ligados por padrão, WCAG 2.1.4). Quando desligados, teclas de um único caractere não disparam ações e saem dos tooltips e de `aria-keyshortcuts`.

#### Buscar páginas e camadas

A barra de busca no topo do painel esquerdo (`Ctrl/Cmd+K` ou `Ctrl/Cmd+F`, `Esc` para limpar e devolver o foco) filtra **Páginas** e **Camadas** sem diferenciar acentos, por nome, tipo do nó ou conteúdo de texto. Os ramos com correspondência se expandem temporariamente com ancestrais esmaecidos sem alterar suas preferências salvas, e resultados em outras páginas carregadas aparecem em **Em outras páginas** para ir direto ao nó com um clique.

### Seleção, agrupamento e ordem das camadas

#### Selecionar e agrupar

- `Shift`+clique ou `Cmd`+clique (no canvas ou em Camadas) adiciona ou remove um nó da seleção.
- `Ctrl`+clique seleciona o nó sob o cursor, atravessando grupos e instâncias.
- Arrastar no vazio desenha uma caixa de seleção.
- Clicar dentro de um grupo seleciona o grupo; duplo clique seleciona o nó sob o cursor.
- Clique direito lista as camadas sob o cursor da frente para o fundo; escolher uma linha seleciona o nó.
- `Ctrl+A` seleciona os irmãos (ou a página inteira).
- `Ctrl+G` agrupa a seleção, `Ctrl+Shift+G` desagrupa e `Ctrl+Alt+G` (`Cmd+Alt+G` no macOS) envolve a seleção num frame.

Arrastar, setas, `Delete` e `Ctrl+D` agem sobre a seleção inteira. Com vários nós selecionados, o inspetor alinha (esquerda, centro, direita, topo, meio, base) e distribui (horizontal ou vertical, com 3 ou mais nós), cada operação em um passo de desfazer.

Cada linha de Camadas pode ocultar ou travar o nó. **Mostrar todos** e **Destravar todos** valem para a página atual, também em um passo de desfazer cada. Esses atalhos ficam inativos enquanto você digita ou quando um controle tem foco de teclado.

#### Ordem das camadas (Z)

Altere o empilhamento com `Page Up` (avança um passo), `Page Down` (recua um passo), `Ctrl+Page Up` ou `Cmd+Page Up` (traz para frente) e `Ctrl+Page Down` ou `Cmd+Page Down` (envia para o fundo). Eles equivalem às diretivas `index` do MCP (`forward`, `backward`, `front`, `back`), num único passo de desfazer cada.

A seção **Ordem** do inspetor reúne as quatro ações com os atalhos no `title` dos botões. Nenhum desses atalhos dispara com o foco num `input`, `textarea`, `select` ou elemento `contenteditable`.

### Mover, redimensionar e alças no canvas

#### Arrastar e trocar de pai

Arrastar um nó sobre um frame ou grupo troca o pai ao soltar (`move` via `applyOps`, um passo de desfazer). Dentro de um frame com auto layout, o ponto de soltura escolhe o índice entre os filhos com um marcador de inserção que acompanha o ponteiro, e os filhos do auto layout também podem ser arrastados. No painel Camadas, arrastar linhas reordena irmãos ou solta num container para trocar o pai.

#### Redimensionar e rotacionar

A seleção mostra quatro alças nos cantos; arrastar uma mantém o canto oposto fixo. Segure `Shift` para manter a proporção atual (o eixo com o maior delta lidera), ou `Shift+Alt` para travar um quadrado 1:1. Uma dica sob a medida mostra o travamento ativo (`Proporção · Shift` ou `1:1 · Shift+Alt`). Cada redimensionamento é um passo de desfazer.

Em nós rotacionados, o contorno, as alças dos cantos e a alça de girar acompanham a caixa rotacionada (os mesmos cantos de `get_bounds`). Arrastar um canto segue os eixos do próprio nó para manter o canto oposto parado. A alça de girar fica logo fora da aresta superior, e segurar `Shift` trava o ângulo em incrementos de 15°. O marquee só seleciona um nó rotacionado quando o retângulo toca essa caixa rotacionada.

#### Snap inteligente, guias de alinhamento e trava de proporção

Arrastar ou redimensionar pelos cantos no canvas encaixa magneticamente nas bordas de irmãos, pai e página, nos centros e em espaçamentos iguais (X e Y), exibindo guias vermelhas nítidas, marcadores `×`, faixas de espaçamento igual e pílulas de distância em pixels. Segure `Ctrl`/`Cmd` para suspender o snap temporariamente durante o gesto, ou use o botão persistente **Ímã** na barra de zoom (`paprika.snap`, ligado por padrão).

Segurar `Shift` ao desenhar um novo frame, retângulo, elipse, caixa de texto ou forma de diagrama trava a proporção ao vivo em `1:1`. Ao lado de `L × A` no inspetor, o botão persistente **Travar proporção** (`paprika.ratioLock`) mantém a proporção ao redimensionar pelos cantos ou editar números (segure `Shift` para destravar temporariamente, ou `Shift+Alt` para forçar `1:1`).

#### Prévia e rótulos das alças

As alças indicam o que alteram antes mesmo do arraste (PAP-A-121). Cada tipo tem forma e cursor próprios:

- Cantos quadrados usam uma seta de redimensionar que gira com o nó.
- O botão redondo de girar traz uma seta curva e o cursor de girar.
- Barras cheias de padding e barras vazadas de gap (com um traço) usam uma seta de redimensionar no sentido do lado ou do gap.
- Pontas de seta redondas e alças de gradiente em losango usam o cursor de mover.

Parar o mouse por 150 ms sobre uma alça, ou chegar nela com `Tab`, acende o que será alterado (as duas bordas de um canto, o arco do giro, a faixa do padding ou do gap, o nó em que a ponta da seta está ligada ou a linha do gradiente) e exibe a propriedade e o valor atual, como `Padding superior · 16`, `Gap · 20`, `Largura e altura · 320 × 140`, `Rotação · 0°` ou `Fim da seta · ligado a Card`. Durante o arraste, o rótulo acompanha o valor ao vivo.

Como alças e rótulos são sobreposições do DOM, ficam iguais nos renderizadores DOM e WASM·GPU e mantêm o tamanho na tela em qualquer zoom. Em telas de toque, o rótulo aparece enquanto você pressiona. Os pontos de caminho mantêm a forma atual e ainda não exibem rótulo.

#### Medir distâncias

Com um ou mais nós selecionados, segure `Alt` e aponte para outro nó para ver as distâncias em vermelho, em pixels do documento (até duas casas decimais):

- Apontar para o pai ou qualquer ancestral mostra os quatro insets até as bordas dele. Apontar para a própria seleção ou para o vazio do pai mede até o pai direto.
- Um irmão na mesma faixa horizontal ou vertical mostra uma linha no vão.
- Um irmão em diagonal mostra um vão por eixo, com guias tracejadas até as bordas mais próximas.
- Um irmão sobreposto mostra as distâncias entre as bordas correspondentes.

`Alt` resolve o nó sob o cursor como um clique comum (o grupo inteiro); `Alt+Ctrl` mede até o nó mais fundo. Vários nós selecionados medem pela caixa que envolve todos, e nós rotacionados usam a caixa alinhada. Linhas e valores mantêm o tamanho em qualquer zoom e ficam iguais no DOM e no WASM. A medição desativa durante arraste, redimensionamento ou edição de texto, onde `Alt` mantém sua função de edição.

### Layout: espaçamento, centralização e grades

#### Alças de espaçamento do auto layout

Um frame com auto layout (linha ou coluna) selecionado exibe uma barra em cada aresta de padding e em cada espaço entre filhos no fluxo, incluindo o espaço entre linhas quebradas.

- Arraste uma barra de padding para mudar aquele lado. Quando os quatro lados diferem, `padding` é gravado como cima, direita, baixo, esquerda. Segure `Alt` para aplicar o mesmo valor aos quatro lados.
- Arraste uma barra de espaço ao longo do fluxo para alterar `layout.gap` (o mesmo valor no eixo principal e entre linhas quebradas).

O layout flex atualiza ao vivo enquanto o ponteiro está pressionado e grava um passo de desfazer ao soltar. Um clique sem movimento não escreve nada. Frames travados, instâncias e cópias de componente não mostram as barras; em frames rotacionados, elas acompanham a rotação.

#### Centralizar conteúdo

Quando um frame tem filhos (texto, ícone ou imagem), o inspetor mostra a seção **Conteúdo**, com um resumo de uma linha dos filhos, dois grupos de alternadores de ícones (Horizontal: esquerda, centro, direita; Vertical: topo, meio, base) e o botão **Centralizar**.

Esses controles editam o auto layout do frame (o mesmo da seção **Layout auto**):

- **Centralizar** liga um layout em linha (mantendo layouts em coluna como coluna), define `justify` e `align` como `center`, zera o padding e mantém o gap atual. Os filhos entram no fluxo e deixam de usar posições x e y manuais.
- Cada grupo muda um eixo e preserva o outro. Em linha, Horizontal controla `justify` e Vertical controla `align`; em coluna, os dois invertem. Nenhum alternador fica ativo enquanto os filhos estão em posição manual ou o layout usa `stretch` ou `between`.
- `Alt+C` no canvas, **Centralizar conteúdo** no menu de clique direito e o botão aplicam a ação em todos os frames selecionados, num só passo de desfazer. Quando todos os frames selecionados já estão centralizados, `Alt+C` e o item de menu removem o auto layout para desfazer a centralização.

Retângulos e elipses não guardam filhos no modelo do documento, mas o Paprika trata formas com conteúdo por cima automaticamente. Quando há texto, ícones ou imagens desenhados sobre um retângulo ou uma elipse circular (irmãos acima dele, totalmente dentro dos limites, visíveis, destravados, até 64 irmãos examinados, sem rotação, fora de pai com layout auto e fora de instância), a seção **Conteúdo** aparece na forma. Ao aplicá-la, a forma vira um frame no lugar (mesmo id, geometria, fill, traço, raio, efeitos e ordem Z; a elipse recebe `radius` igual à metade do tamanho), adota o conteúdo sem movê-lo e aplica o layout centralizado em um passo de desfazer que restaura o retângulo ou a elipse originais.

Uma forma sem nada sobre ela mostra apenas a dica para adicionar texto ou ícone. Um frame sem filhos oculta a seção **Conteúdo**.

#### Grades

Um frame com **Layout auto** no modo **grade** lista as trilhas no inspetor em **Colunas** e **Linhas**. Cada linha traz um menu de tipo (`px`, `fr`, `hug`), o valor (oculto no `hug`) e o botão de remover. **+ coluna** e **+ linha** adicionam trilhas (até 24), e a última coluna não pode ser removida.

Trocar o tipo preserva o tamanho atual: `fr` vira `px` no tamanho medido e `px` vira `1fr`. Sem `rows` declaradas, as linhas ficam em **automático (hug)**; **+ linha** grava linhas explícitas e **Automático** apaga essa lista.

O espaçamento vira dois campos, **Gap coluna** e **Gap linha**, ligados por um elo. Com o elo ligado, só `gap` é gravado; desligar copia `gap` para `columnGap` e `rowGap`, e ligar de novo usa o gap de coluna nos dois.

Filhos de uma grade mostram **Célula na grade** em **Posição e tamanho**, com início e span de coluna e de linha. Deixar o início vazio mostra `"auto"` para posicionamento automático, e o inspetor avisa quando o span ultrapassa as trilhas declaradas.

No canvas, o frame em grade selecionado mostra as células com bordas tracejadas, os valores declarados das trilhas (`1fr`, `160`, `hug`) acima das colunas e à esquerda das linhas e uma barra arrastável por faixa de gap, posicionada no maior trecho livre de filhos com span. Arrastar muda `columnGap` ou `rowGap` (ou `gap` com o elo ligado; `Alt` altera os dois), acende a faixa e exibe um selo com o valor. Um filho selecionado destaca a área ocupada e mostra um selo como `col 1 / span 2 · lin auto / span 2`. Ambos leem as trilhas direto do motor de layout, mantendo a paridade entre DOM e WASM.

### Texto, cores, componentes e temas

#### Edição de texto no canvas

Dê duplo clique num nó de texto para editar direto no canvas. A barra inline aplica negrito, itálico, tamanho, cor e link à seleção (o campo **Endereço do link** aplica à seleção e remove o link sob o cursor). `Enter` quebra a linha, e `Esc` ou `Ctrl/Cmd+Enter` gravam `text` e `runs`. Substituir a string inteira no inspetor apaga `runs`.

Um link sem cor própria herda a cor do texto e recebe sublinhado (espessura `max(1px, 0.06em)`, deslocamento `0.15em`, skip-ink automático), com aparência idêntica no editor, no canvas, no screenshot e nos exports. O canvas pinta os mesmos trechos da exportação HTML. Como `<a>` dentro de `<a>` é HTML inválido, quando um bloco com `href` contém outro link em qualquer profundidade, a exportação escreve o bloco como `<div>` com um `<a>` vazio cobrindo o bloco (como primeiro filho, nomeado pelo nome do nó, senão pelo texto, senão pelo `href`) e eleva os links internos acima dele.

#### Família tipográfica e fontes do workspace

O campo **Fonte** do inspetor é um combobox (`FontPicker`) com pilhas comuns, fontes importadas no workspace (marcadas com o selo **Workspace**), famílias já usadas no documento e fontes do sistema sob demanda. Abrir a lista nunca consulta o sistema operacional; clique em **Usar fontes do sistema…** para chamar a Local Font Access API (`queryLocalFonts`) quando o navegador suportar. Digitar um nome fora da lista e escolher **Usar "..."** (ou teclar `Enter`) grava um `fontFamily` livre.

Clique em **Importar fontes…** no seletor para abrir o diálogo **Fontes do workspace** e embutir arquivos `TTF`, `OTF`, `WOFF` ou `WOFF2` em `doc.fonts` (`import_font`). O Paprika inspeciona metadados OpenType (`family`, `weight`, `italic`) e flags de licença `OS/2 fsType` antes de salvar; as fontes importadas carregam na hora no canvas via `@font-face`, fazem shaping offline no `paprika-render`, geram subset automático em SVG/PDF e emitem declarações `@font-face` / Google Fonts nos exports de código.

Para manter uma biblioteca pessoal entre workspaces, abra **Configurações › Fontes** (`/settings?section=fonts`, apoiado pela tabela SQLite `user_fonts` e pelas rotas `/api/user-fonts`): importe arquivos `TTF`, `OTF`, `WOFF` ou `WOFF2` (deduplicados por SHA-256), exporte o binário original (`GET /api/user-fonts/:id/file`), remova fontes com confirmação (sem afetar cópias já embutidas em workspaces) e explore cada glifo numa grade virtualizada e pesquisável com prévia vetorial do contorno, guias tipográficas alternáveis (ascender, altura de maiúsculas, x-height, linha de base, descender, LSB/RSB e bounding box) e parâmetros OpenType (`UPEM`, GID, codepoints, largura de avanço, bearings, tags de features `GSUB`/`GPOS` e eixos variáveis `fvar`).

#### Campos de cor e gradientes

Clicar num swatch abre um seletor próprio com plano de saturação/valor, controles de matiz e alpha e campos hex e RGB. O conta-gotas usa a EyeDropper API quando disponível no navegador; caso contrário, o próximo clique no canvas lê a cor do nó sob o ponteiro.

Tokens de cor do documento aparecem como swatches e gravam `$token`, cores recentes ficam salvas no navegador e qualquer alpha abaixo de 1 grava `rgba(...)`. Tecle `Enter` ou `Espaço` no swatch para abrir o seletor, use as setas para mover o controle ativo e `Escape` para fechar e devolver o foco ao swatch.

Um nó selecionado e sem rotação com `gradient` estruturado exibe alças no canvas para ângulo, centro, raio e cada stop. Como o `nodeStyle` pinta esse mesmo objeto, canvas, screenshot e export ficam idênticos.

#### Componentes locais e modos de tema

Para criar um componente local, selecione um frame e clique em **Tornar componente** no inspetor; depois use **Nova instância**. Clicar dentro de uma instância seleciona a instância inteira; dê duplo clique num filho (ou selecione-o em Camadas) para sobrescrever texto, cores, opacidade ou visibilidade. Mudanças no componente chegam a todas as instâncias, e **Desanexar** transforma a instância em nós comuns.

No painel do documento do inspetor, você vê os tokens por modo de tema e adiciona um modo com `dark: bg = #14161f`. Definir **Modo de tema** num frame ou página aplica o modo a tudo o que está dentro.

### Diagramas e caminhos vetoriais

#### Diagramas

Crie formas e conectores com atalhos de uma tecla:

- `S` caixa, `D` losango (decisão), `G` triângulo, `C` cilindro, `B` paralelogramo, `U` nuvem, `N` nota adesiva
- `A` seta

Um clique cria a forma no tamanho padrão (ou arraste para definir o tamanho) e já abre o texto para edição. Dê duplo clique numa forma para editar o texto de novo (`Enter` quebra linha; `Esc`, `Ctrl+Enter` ou clicar fora confirmam).

Com a ferramenta de seta (`A`), arraste de uma forma até outra para prender as duas pontas, que passam a acompanhar as formas quando elas se movem; soltar uma ponta no canvas vazio fixa a ponta naquele ponto. Uma seta selecionada exibe uma alça em cada ponta para prender numa forma ou soltar no canvas vazio (um passo de desfazer). Apagar uma forma apaga as setas ligadas a ela. Pelo inspetor você adiciona um rótulo no meio da seta (`"sim"`, `"não"`, na cor do traço), alterna entre cotovelo e reta, escolhe o lado de cada ponta e ajusta pontas de seta e tracejado.

#### Edição de pontos

Dê duplo clique num vetor para editar seus pontos:

- Arraste um ponto para movê-lo junto com as alças, ou arraste uma alça para ajustar a curva (a alça oposta espelha o movimento; segure `Alt` para mover só uma).
- Dê duplo clique num ponto para alternar entre canto e suave.
- Dê duplo clique no contorno para adicionar um ponto.
- Tecle `Delete` para remover o ponto selecionado.
- Tecle `Esc` ou `Enter` para encerrar.

Cada gesto é um passo de desfazer. Curvas quadráticas e arcos viram curvas cúbicas depois de editados.

### Importar, colar, exportar e links

#### Arrastar arquivos e importar

Solte arquivos PNG, JPEG, WebP, AVIF, GIF, SVG, HTML ou Aseprite (`.ase`/`.aseprite`) do sistema no canvas para importar no ponto de soltura. O diálogo Importar aceita os mesmos formatos:

- Imagens raster viram nós `image` com data URI.
- SVG e HTML passam pelos mesmos importadores do colar.
- Arquivos do Aseprite viram nós `sprite` editáveis (com camadas, frames, paleta e tags), decodificados pelo servidor em `POST /api/sprite/import`, que aceita o arquivo cru de até 3,5 MB e devolve `{node, warnings}`.

#### Colar e exportar SVG

`Ctrl+V` com SVG, HTML (como conteúdo copiado de uma página web) ou uma imagem raster (PNG, JPEG, WebP, AVIF, GIF) na área de transferência cria nós editáveis dentro do frame selecionado, ou no centro da página visível. Imagens coladas viram nós `image` com `src` em URI `data:image/` (o mesmo caminho do `import_image`). Arquivos `.fig` e PDF são recusados.

O botão `⇩` da barra baixa a seleção (ou a página atual, sem nada selecionado) como SVG.

#### Links diretos

Copie um link direto para nós ou páginas de três formas:

- Clique com o botão direito no canvas (para a seleção ou a camada mais acima sob o cursor) ou no menu de Camadas e escolha **Copiar link**.
- Abra o menu de uma página (clique direito, `Shift+F10` ou tecla de menu de contexto) e escolha **Copiar link da página**.
- Tecle `Alt+L` para copiar o link da seleção, ou da página em vista se nada estiver selecionado.

O formato do link é `http://127.0.0.1:4777/w/<workspace>?page=<página>&node=<id>,<id>`. Um toast confirma a cópia com o endereço; quando o navegador bloqueia a área de transferência, o toast mostra o link para copiar à mão.

Abrir o link carrega o workspace só naquela aba (sem mudar o workspace ativo do servidor), troca para a página indicada, seleciona os nós e centraliza a vista neles. IDs que não existem mais são ignorados. Se nenhum nó existir mais, o app abre a página do link (ou a primeira página, se ela também sumiu) e avisa. Se o workspace não existir neste servidor, volta à página de workspaces explicando o motivo. Os parâmetros `page` e `node` saem da barra de endereço assim que o link abre.

### Desfazer por autor e histórico

`Ctrl+Z` (e o botão Desfazer da barra) desfaz o último passo aplicado do humano desta aba, nunca o de um agente. `Ctrl+Y` e `Ctrl+Shift+Z` refazem o último passo desfeito nesta aba.

Um aviso (`role="status"`, um por vez, cerca de 6 s, pausado com mouse ou foco em cima) informa o resultado:

- `"Desfeito: <passo>"` com o botão **Refazer**.
- `"Desfeito o seu passo: <passo>. N passos de agentes mais recentes foram mantidos."` quando agentes escreveram depois de você.
- `"Nada seu para desfazer. Os últimos passos são de <agente>."` com **Ver histórico** quando os passos recentes pertencem a outro autor.
- `"Não dá para desfazer só este passo: passos mais recentes mexeram nos mesmos elementos."` quando o desfazer seletivo não é seguro (nada é alterado).

`Ctrl+H` (ou o menu da barra, ou **Ver histórico**) abre o painel Histórico. Ele lista até 500 passos do mais recente ao mais antigo, agrupados por autor, marcando os desfeitos como `"desfeito"` e filtrando por **Todos** ou **Só meus**. Clicar num passo seleciona os nós dele no canvas e os centraliza. O menu de cada passo tem **Desfazer este passo**, **Refazer este passo**, **Selecionar nós do passo** e **Copiar rótulo**. Seus passos desfazem direto; desfazer um passo de agente pede confirmação num diálogo de alerta destrutivo.

#### Como o desfazer seletivo funciona

Cada passo do histórico guarda quem o fez (`actor`) e a pegada do que tocou (IDs de nós, listas de filhos alteradas e acoplamento de layout e de componentes), calculada a partir do inverso do passo e salva em `history.meta`.

Desfazer um passo que não é o mais recente executa um desfazer seletivo. O servidor aplica o inverso guardado sobre o documento atual como uma escrita normal (incremento de versão, delta no WebSocket e persistência) apenas se nenhum passo mais novo ainda aplicado tiver pegada sobreposta e se o inverso ainda se aplicar. Caso contrário, nada é gravado e o resultado é `conflict`.

O passo desfeito vai para a lista de refazer marcado com o autor que o desfez. O refazer passa pela mesma verificação de conflito contra passos mais novos e exige que os refazeres pendentes acima dele sejam aplicados antes. Uma nova escrita limpa apenas o refazer de quem escreveu.

- No WebSocket, `Ctrl+Z` envia `{"type":"undo","mode":"own"}` e o painel usa `{"type":"undo"|"redo","mode":"step","step":<id>}`. Ambos respondem com um `ack` trazendo `step` (`result` é `undone`, `redone`, `nothing`, `conflict` ou `missing`, além de `label`, `actor`, `newer` e `withActor`).
- `GET /api/workspaces/<id>/history` devolve o feed do painel Histórico.
- O `undo`/`redo` do MCP e o `undo`/`redo` simples do WebSocket mantêm o comportamento linear (o passo mais novo de qualquer autor), agora com a mesma checagem de conflito no refazer.
- Mudanças vindas de um par do time não são passos do histórico, então o desfazer seletivo não as enxerga.

### Atividade, presença dos agentes e comentários

#### Atividade

Edições feitas por agentes piscam no canvas e aparecem em "Atividade". Cada linha mostra o ator (ponto colorido e nome), a ação, o tempo relativo, o agrupamento em lote de edições seguidas do mesmo ator e o marcador `"agora"` indicando a posição de desfazer/refazer. Rótulos longos truncam com o texto completo em `aria-label`.

Passar o mouse numa linha mostra para onde ela leva (como `"Ir até 2 nós de claude"`). Clicar numa linha abre a página correspondente (carregando-a antes se a aba ainda não a tiver carregado), seleciona os nós daquele passo e os centraliza na viewport.

#### Presença dos agentes e modo seguir

Cada agente conectado pelo MCP aparece no canvas com cursor, nome e cor próprios, como numa sessão multiplayer. Duas sessões do mesmo cliente ganham nomes distintos (`"claude-code"`, `"claude-code 2"`). A presença não é salva: um agente ocioso esmaece após 15 s e desaparece após 2 minutos.

Cada chamada de ferramenta (incluindo leituras) leva o cursor do agente até os nós envolvidos, contorna-os e mostra o que ele está fazendo. A lista no canto superior direito mostra quem está no documento; clicar num agente abre a página dele, seleciona os últimos nós tocados e centraliza a viewport (esperando a página chegar se ainda não estiver carregada).

Clique no botão de mira de uma linha para **seguir** o agente. A viewport ganha um contorno na cor dele, um chip abaixo da toolbar exibe `"Seguindo <agente>"` com a ferramenta atual (ou estado ocioso) e a câmera acompanha cada nó lido ou escrito em seguida, trocando de página quando preciso, no máximo a cada 300 ms, sem mexer na sua seleção nem alterar o zoom. O modo seguir termina com um toast curto ao teclar `Esc`, clicar em **Parar** ou no botão pressionado, fazer pan ou zoom manual, acionar Enquadrar, trocar de página ou quando o agente sai do workspace.

Os nós criados por um agente aparecem de uma vez na forma final, tanto no DOM quanto na camada WASM. Apenas o contorno do agente percorre os nós na ordem da árvore para mostrar o que ele montou, levando no máximo cerca de 2 s por escrita (filas longas aceleram e pulam alguns nós). Dois agentes escrevendo ao mesmo tempo recebem cada um seu próprio percurso. Com `prefers-reduced-motion`, o percurso é pulado e apenas o estado final aparece.

#### Comentários e pinos

Tecle `I` (ou clique no botão de pino na barra de ferramentas) para usar **Comentar**. Clique num elemento para apontá-lo ou arraste para marcar uma área, depois escreva na caixa ao lado do pino (`Ctrl+Enter` envia, `Esc` cancela).

Escolha o destinatário em **Para**:

- **Qualquer agente** (padrão): o comentário vira tarefa para agentes.
- Um agente pelo nome: apenas esse agente pode pegá-lo.
- **Todos do time** ou uma pessoa específica do time (sem modo time, a opção para pessoas é **Só uma nota**, que nenhum agente lê como tarefa).

Comentários abertos aparecem no canvas como pinos numerados: vermelhos para agentes ou na cor da pessoa para membros do time. Quando um agente pega um comentário com `act_on_pin {action: "claim"}`, o pino assume a cor e o nome dele; `act_on_pin {action: "resolve"}` remove o pino do canvas.

Tecle `Shift+I` (ou clique no chip na barra superior) para abrir o painel **Comentários**. O chip da barra superior diz `"N para você"` enquanto houver comentários abertos direcionados a você, e mostra o total de comentários abertos nos demais casos. No painel, filtre por destinatário (**Para mim**: endereçados a você ou a todos; **Agentes**; **Todos**) e estado (abertos, resolvidos, todos). Cada card mostra o fio de respostas (pessoas e agentes), o campo **Para** editável e ações para ver no canvas, reabrir, marcar como resolvido ou apagar. Tanto o compositor do pino quanto o do painel acrescentam respostas, e o painel e o compositor de comentários podem ser arrastados livremente pelo canvas. Comentários também aceitam até 6 referências externas anexadas — imagens raster (`PNG`, `JPEG`, `WebP`, `GIF`, até 5 MiB por upload ou `Ctrl+V`) e links `http(s)` com rótulos opcionais — acessíveis aos agentes via `list_pins`, `wait_for_events` e `act_on_pin` (`claim`).

Links deste workspace colados num pino ou resposta viram etiquetas clicáveis com o nome do nó (`Nome +2` para vários nós, ou o nome da página para links de página) e levam direto ao destino. Links de outros workspaces e endereços externos continuam texto simples. Apontamentos não fazem parte do design: não entram no export nem no histórico de desfazer.

#### Rotas HTTP e eventos de comentários

| Rota | Comportamento |
| --- | --- |
| `GET /api/pins` | Lista pinos (aceita `?workspaceId=` e `?status=`). |
| `POST /api/pins` | Cria um pino (`{region, text, nodeId?, pageId?, workspaceId?, to?}`). |
| `PATCH /api/pins/<id>` | Atualiza `{status: "open" | "resolved"}`, `{text}` ou `{to}`, onde `to` é `""` (qualquer agente), `"agent:<nome>"`, `"people"` ou `"person:<id>"`. |
| `POST /api/pins/<id>/replies` | Acrescenta uma resposta (`{text}`). |
| `DELETE /api/pins/<id>` | Exclui um pino. |

O WebSocket envia `{type:"pins", rev}` sempre que os pinos mudam.

#### Chat no canvas

Tecle `Shift+C` (ou clique na pílula flutuante na base do canvas, com contador de não lidas) para abrir o dock de **Chat** do workspace, compartilhado entre pessoas e agentes MCP conectados ([ADR 0025](adr/0025-chat-no-canvas.md)). As mensagens vivem em um canal próprio por workspace (fora do histórico de desfazer e dos exports do documento, sincronizado P2P no modo time), suportam endereçamento `to` (`""`, `"agent:<nome>"`, `"people"`, `"person:<id>"`), exibem chips clicáveis de nós citados que focam a câmera e mostram indicadores de digitação e resposta de agentes. Os agentes interagem por `read_chat`, `wait_for_events` e `post_chat`.

#### Conectar agente e overlay de verificação visual

Clique em **Conectar agente** no menu lateral da visão geral, no cabeçalho do editor (quando não houver agente ativo) ou no rodapé do popover de agentes ativos para copiar a URL `/mcp` ao vivo e trechos prontos para Claude Code, Cursor, Codex, VS Code ou clientes HTTP/stdio genéricos (já com placeholder de token e aviso de porta alternativa no app desktop).

Quando há um relatório de [verificação visual](verificacao-visual.md) publicado para o workspace (`paprika verify publish`), os frames verificados exibem uma pílula de pontuação no canvas, overlay pixel a pixel de diff/captura com controle de opacidade e o painel **Verificação visual** (seletor de rodadas, diagnósticos de pixels/contraste e decisões humanas **Aprovar mesmo assim** / **Pedir ajustes**).

## Protótipos, animações e molduras de dispositivo

### Presets de tela e molduras de dispositivo

Selecione qualquer frame raiz para abrir **Dispositivo e preset** no inspetor:

- Escolha entre 8 presets integrados (`ios-phone`, `android-phone`, `ios-tablet`, `android-tablet`, `notebook-13`, `notebook-15`, `desktop-mac`, `desktop-pc`) com troca de orientação retrato/paisagem em um clique.
- Ative molduras geométricas de dispositivo com guias opcionais de área segura (renderizadas apenas como overlay no canvas e omitidas nos exports de código).
- Troque para a categoria **Personalizado** para abrir o diálogo **Moldura personalizada**, enviar uma moldura PNG, SVG ou WebP para `doc.assets`, calibrar os recuos (`top`/`right`/`bottom`/`left`) ao vivo e reutilizar molduras salvas em outros frames e no modo **Apresentar / Demo**.

### Fluxos interativos e modo Apresentar / Demo

Na seção **Interações** do inspetor, adicione até 16 interações a qualquer nó (`click`, `hover`, `press`, `key` → `navigate`, `back`, `open-overlay`, `close-overlay`, `swap-variant`, `scroll-to`) com transições opcionais (`instant`, `dissolve`, `slide`, `push`, `smart-animate`). Marque telas iniciais com `flowStart` para exibir setas curvas de fluxo e pílulas clicáveis **Início** no canvas.

Tecle `Shift+P` (ou clique em **Apresentar** na barra superior) para abrir o player **Apresentar / Demo** em tela cheia com troca de fluxos/telas, histórico de navegação, overlays com fechamento ao clicar fora, troca efêmera de variantes, destaque de hotspots e molduras alternáveis.

### Animações de tela e fluxo

Ative **Animação** em um frame no inspetor para criar trilhas de keyframes (`x`, `y`, `width`, `height`, `rotation`, `opacity`, `scale`) com curvas `linear`, `ease-out`, `ease-in`, `ease-in-out` ou `spring`, duração e loop. Tecle `Shift+A` para abrir a **Timeline de animação** recolhível na base do canvas com reprodução e scrubbing ao vivo sem alterar o documento. Tanto a timeline quanto o modo **Apresentar / Demo** respeitam `prefers-reduced-motion`.

## Página de design system

Quando o workspace tem tokens, componentes ou design system ([ADR 0019](adr/0019-design-system-no-workspace.md)), uma entrada **Design system** com ícone próprio fica fixa acima da lista de páginas. Ela não pode ser renomeada, apagada nem arrastada.

Ao abri-la, o app desenha uma visão gerada a partir do documento, sem criar nós no canvas, exibindo o mesmo conteúdo que `get_design_system` devolve aos agentes:

- Cartões de tokens por coleção, com uma amostra para cada modo, barras para escalas de medidas e amostras de fontes.
- Prévias de cada componente agrupadas conforme o design system, cada uma com **Abrir no canvas** para ir à página dele, selecioná-lo e centralizá-lo.
- Fontes do design system com prévia ao vivo da família, selos de papel tipográfico (ex.: `Display`, `Corpo`, `Mono`), status embutida/web e token `$font-*` vinculado. Clique em **Adicionar fonte** para vincular uma fonte de **Configurações › Fontes** (**Minha biblioteca**), enviar um arquivo diretamente ou registrar uma família web em um passo desfazível (embutindo em `doc.fonts` e criando o token `fontFamily` opcionalmente). Tanto fontes locais quanto herdadas de bibliotecas aparecem no topo do seletor de **Fonte** do workspace (grupo `Design system`) com seus selos de papel, e carregar ou atualizar uma biblioteca traz automaticamente suas fontes embutidas para o workspace.
- Regras com a contagem atual de avisos em cada regra que possui checagem.

Regras locais podem ser editadas no lugar. Clique em **Editar** para mudar o texto, o tipo de checagem (nenhuma, `token-only`, `scale`, `font`, `prefer-component`) e os campos da regra, e depois em **Salvar regra** para gravar uma única op `set_design_system` (desfeita com um `Ctrl+Z`). Regras vindas de bibliotecas são somente leitura e exibem o selo da biblioteca.

Cada aviso também aparece em **Revisão** no painel de propriedades (com nada selecionado), trazendo a regra, o texto dela, o valor encontrado e o token esperado. Clique em **Usar $token** para corrigir num único update onde isso se aplica (preenchimento, cor, traço, campo de fonte, raio, gap ou padding), ou em **Ver regra** para abrir a página de design system. Escolher uma página, seguir um agente ou abrir um link fecha a página.

## Editar os pixels de um sprite

Dê duplo clique num sprite (ou selecione-o e tecle `Enter`) para entrar na edição de pixels. Tecle `Esc`, clique em **Concluir**, selecione outro nó ou troque de página para sair.

### Ferramentas de pixel e pintura

Na edição de sprite, a barra de ferramentas exibe as ferramentas de pixel:

| Ferramenta | Atalho | Observações |
| --- | --- | --- |
| Lápis | `B` | Segure `Alt` para conta-gotas temporário |
| Borracha | `E` | Apaga pixels |
| Balde de tinta | `G` | Preenchimento por área |
| Conta-gotas | `I` | Captura cor |
| Linha | `L` | Segure `Shift` para travar em 45° |
| Retângulo | `U` | Segure `Shift` para quadrado |

O botão esquerdo pinta com a cor primária, o direito pinta com a secundária e `X` inverte as duas. A barra sobre o canvas mostra o sprite, o tamanho do pincel, a grade de pixels e o papel vegetal. O painel da direita vira a paleta, onde clique escolhe a cor primária e clique direito escolhe a secundária.

O traço aparece ao vivo enquanto você desenha e vai para o documento como uma única op `paint` ao soltar, então `Ctrl+Z` desfaz o traço inteiro. A pintura atua na camada visível e destravada mais alta, ou na camada selecionada no painel de camadas. Tentar pintar numa camada travada não altera nada e mostra um aviso.

### Cels vinculados e edição de paleta

Ao tentar pintar num frame cujo cel repete outro frame (cel com link), o Paprika pergunta antes. **Separar e pintar** cria uma cópia própria dos pixels para esse frame e pinta o pixel clicado numa op `paint` com `unlink: true` (um passo de desfazer); **Cancelar** mantém os dois frames vinculados.

Abaixo das amostras, o campo de cor edita a entrada primária (`#rrggbb` ou `#rrggbbaa`; uma entrada que era `$token` vira cor fixa) e repinta todos os pixels que usam esse índice em todos os frames. Clique em **+** para criar uma nova entrada com a cor primária e selecioná-la. Cada edição envia um `update` da `palette` do sprite, levando cerca de 16 ms e 1,3 KB no WebSocket num sprite 256×256 com 8 camadas × 24 frames, porque os dados das camadas não mudam.

### Linha do tempo e reprodução

A linha do tempo abaixo do canvas exibe camadas (a de cima primeiro) × frames. Um ponto indica um cel normal, um anel com traço indica um cel que repete outro frame e o frame atual fica destacado. Clique numa célula ou navegue com as setas para escolher camada e frame; os ícones de olho e cadeado ocultam e travam camadas (um `update` cada, como no painel de camadas). Tags aparecem como faixas sobre seus frames com a direção (`→`, `←`, `↔`).

A barra de reprodução permite avançar e voltar frames (`,` e `.`), tocar e pausar (`Enter`, inclusive numa célula), alternar o papel vegetal, editar a duração do frame atual (`D`, em ms, num `update` dos `frames` do sprite) e ligar ou desligar a repetição. A reprodução segue a duração de cada frame. Quando o frame atual está dentro de uma tag, toca apenas essa tag na direção configurada (para frente, para trás ou ida e volta); fora de uma tag, toca todos os frames. A reprodução é estado local do editor e nada é gravado enquanto toca.

## Renderizador: Automático ou Modo compatibilidade (DOM)

O menu à direita do controle de zoom escolhe como o canvas desenha as formas ([ADR 0002](adr/0002-renderizador-canvas-rust-wasm.md), [ADR 0026](adr/0026-canvas-gpu-nativo-desktop-linux.md)):

- **Automático** (padrão): escolhe automaticamente o backend de hardware mais rápido — **Vulkan nativo no desktop Linux** (`native-gpu`), depois **WebGPU no navegador** (`gpu`), com fallback silencioso para **DOM** (`Auto · DOM`) quando não há GPU em hardware disponível (evitando regressão de pan/zoom e escritas em renderização por software single-thread). A barra de zoom exibe o backend ativo (`Auto · Vulkan`, `Auto · GPU` ou `Auto · DOM`). Quando um backend GPU está ativo, o core faz o layout do texto (com os mesmos avanços, kerning e quebras de linha da Inter usados pelo `get_bounds`, [ADR 0012](adr/0012-render-no-servidor-sem-chromium.md)) e o renderizador desenha os contornos dos glifos a partir dos arquivos servidos em `/fonts/` (mantendo o texto no DOM se o carregamento falhar).
- **Modo compatibilidade (DOM)** (`dom`): desenha cada nó como elemento HTML estilizado pelo `nodeStyle`, útil para diagnóstico ou drivers gráficos instáveis.

### Persistência e sobrescrita por URL

A preferência (`auto` ou `dom`) fica salva no navegador (`localStorage`, chave `paprika.renderer`). Testes automatizados e benchmarks ainda podem forçar um backend específico pela URL com `?renderer=dom`, `?renderer=cpu`, `?renderer=gpu`, `?renderer=native-gpu` ou `?renderer=auto`. Capturas (`?capture=`) usam sempre `cpu` nos modos de GPU para o resultado não depender do hardware gráfico da máquina.

### Fallback para o DOM

Nós que a camada WASM não consegue desenhar com exatidão continuam pintados pelo DOM. Isso inclui filter ou backdrop filter que não seja desfoque, backdrop filter em elipse ou path, qualquer filter ou backdrop filter na WebGPU, sombra, outline ou gradiente em path, cor que o core não resolve (`hsl()` ou nomes de cor desconhecidos), texto fora da Inter ou com trechos ou link, e imagens que não sejam PNG, JPEG, WebP ou AVIF embutidas como data URL (URLs remotas, GIF e SVG ficam no DOM).

Uma imagem desenhada pela camada WASM permanece no DOM até o navegador decodificar a figura; depois, apenas a caixa continua lá para seleção e clique. Há uma diferença conhecida de empilhamento: texto e imagens do DOM ficam acima das formas desenhadas pelo WASM mesmo quando uma forma vem depois na ordem das camadas, enquanto os elementos pintados pelo WASM respeitam a ordem entre si. Screenshots e exports em HTML não mudam.

A lista completa de regras está em `WASM_FALLBACK_RULES` em `packages/core/src/displayList.ts`, com um teste por regra em `packages/core/test/wasmPaintable.test.ts`:

| Regra | Por quê |
| --- | --- |
| Não é frame, retângulo, elipse, path, imagem, sprite nem texto | Grupos, conectores e nós `shape` ficam no DOM |
| Texto em família fora da Inter (ou padrão, `sans-serif`, `system-ui`), com runs de rich text, com link ou com cor que não é sólida clássica | O renderizador embute três pesos da Inter, um estilo por nó e nenhum sublinhado |
| Raios de canto desiguais, ou dentro de um frame com eles | O renderizador aceita um único raio |
| Dentro de um ancestral rotacionado | O display list gira cada caixa apenas em torno do próprio centro |
| Gradiente, ou cor de preenchimento, borda ou sombra que não é sólida clássica | Gradientes, `oklch()`, `color-mix()`, Display P3 |
| Outline, filter ou backdrop filter | Só em CSS |
| Mais de uma sombra, sombra interna ou qualquer sombra em path | O WASM desenha uma sombra externa em frames, retângulos e elipses |
| Borda tracejada ou pontilhada | Só em CSS |
| Posição da borda diferente de dentro (ou centro para paths) | O WASM traça formas por dentro e paths pela linha central |

### Medição de layout e espessura em paths

O renderizador WASM lê as posições dos nós direto do layout do DOM, em vez de usar coordenadas brutas do documento. `measureBoxes` lê a caixa fracionária exata de cada nó (`getBoundingClientRect` relativo ao mundo, dividido pelo zoom, em unidades de 1/64 px como o motor de layout), incluindo bordas de ancestrais e tamanhos fracionários do auto layout. Nós rotacionados usam o centro e o próprio tamanho, com descendentes encadeando pelos offsets. O `wasm.e2e` valida que cada caixa fica a até 0,1 px do layout do DOM num fixture com bordas internas aninhadas, padding e gaps fracionários, rotação e frame com clip, e compara o resultado pixel a pixel com o DOM.

A espessura de borda em paths usa unidades do `viewBox` em todos os renderizadores (DOM, WASM, screenshot e export). Quando a caixa do path difere do `viewBox`, a borda escala junto com a geometria: `stroke.width: 10` numa caixa 20×20 sobre um `viewBox` `0 0 100 100` resulta em 2 px. O WASM multiplica a espessura pelo mesmo fator `min(w/vw, h/vh)` aplicado aos pontos, e a checagem de sobreposição na ordem de pintura usa a espessura escalada. O `wasm.e2e` cobre caixa ≠ `viewBox` (bordas finas, grossas e pequenas) pixel a pixel contra o DOM e roda no CI em qualquer mudança em `crates/render`, `packages/core`, `apps/web` ou `packages/e2e`.

### Paridade de GPU em hardware real

Como o CI não tem GPU física, o `wasm.e2e` cobre o `vello_cpu`, e o job `"WebGPU in the browser"` roda `pnpm test:gpu` com `PAPRIKA_GPU_HEADLESS=1`. Esse modo abre o Chromium do Playwright em headless com `--use-webgpu-adapter=swiftshader --enable-features=Vulkan --use-angle=vulkan`, onde `?renderer=gpu` aceita o adaptador de software (o modo automático continua recusando).

Sem essas flags, o Chromium headless dispara `device.lost` (`"destroyed"`) assim que um canvas WebGPU é configurado, embora siga desenhando, o que faz a camada voltar para o `vello_cpu`. Em máquinas sem driver de GPU (como runners do GitHub), o loader do Vulkan também precisa de `VK_ICD_FILENAMES` apontando para o `vk_swiftshader_icd.json` que vem ao lado do Chromium, variável configurada pela própria suíte. Antes das cenas, uma página WebGPU simples verifica se o navegador mantém um device válido, evitando que falhas de ambiente apareçam como divergência do renderizador. O SwiftShader valida o caminho WebGPU, embora não teste drivers de fabricantes.

Para verificar em hardware real antes de uma release, rode `pnpm test:gpu` (`packages/e2e/test/gpu`) numa máquina com GPU e tela:

- Abre um Chrome com janela (`/usr/bin/google-chrome` ou `PAPRIKA_CHROMIUM`).
- Captura cada cena em DOM, WASM · CPU e WASM · GPU, nos temas claro e escuro, no zoom de encaixe e três passos acima.
- Falha se a camada não estiver em WebGPU, se pixels da GPU saírem da faixa de cor da vizinhança 3×3 na captura da CPU ou se a GPU divergir mais do DOM do que o `vello_cpu`.
- Cobre 10 quadros sintéticos (`scenes.ts`: formas, traços, cantos, sombras, gradientes, opacidade, rotação, texto, imagens, conectores), todas as fixtures de `packages/e2e/fixtures` e qualquer `.paprika.json` em `PAPRIKA_GPU_EXTRA` (workspaces exportados, fora do git).
- Grava PNGs, diffs e `report.json` em `PAPRIKA_GPU_REPORT`.

A rodada de 2026-11-28 está em [docs/pt-BR/research/gpu-parity-2026-11-28](research/gpu-parity-2026-11-28/README.md). A saída do vello na GPU tem alfa direto, enquanto o canvas espera alfa premultiplicado; a cópia para a superfície faz a premultiplicação em `crates/render/src/present.rs` para que bordas suavizadas sobre o canvas vazio não saiam mais claras que a forma.

### Compilando o renderizador WASM

O `pnpm build` compila o renderizador WASM quando o Rust está instalado (`rustup target add wasm32-unknown-unknown` e `cargo install wasm-bindgen-cli --version 0.2.130`). Sem ele, o build exibe um aviso e o botão fica desabilitado. Definir `PAPRIKA_REQUIRE_WASM=1` transforma o aviso em erro.

### Sombras, outlines e filtros

A seção **Efeitos** do inspetor edita quatro campos visuais:

- `shadow`: um objeto ou uma lista de até 8 itens `{x, y, blur, spread, color, inner?}`. `inner` pinta `inset` na caixa. Paths e shapes mantêm sombras externas como `drop-shadow()` e pintam sombras internas como caixa inset porque o `drop-shadow` do CSS não tem modo inset; nesses nós, o export SVG avisa e omite a camada interna e o spread. Em frames, retângulos, elipses e imagens, os exports SVG e de imagem desenham todas as sombras, incluindo internas e spread.
- `outline`: `{color, width, style?, offset?}`. Quando o traço (centro ou fora) já usa o `outline` do CSS, esse campo vira um anel sólido no `box-shadow` para ambos ficarem visíveis.
- `filter` e `backdropFilter`: `{blur?, saturate?, grayscale?, brightness?, sepia?, invert?, hueRotate?}`. Objetos vazios são recusados.
