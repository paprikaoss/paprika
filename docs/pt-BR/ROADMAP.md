[🇺🇸 English](../../ROADMAP.md) | 🇧🇷 Português

# Roadmap

Para onde o Paprika vai, em três horizontes. Esta página é a versão curta: cada linha aponta para o [backlog](backlog.md), que tem o escopo, as fatias e o status. As releases são feitas à mão, só com o ok do mantenedor, por isso não há datas aqui. Revisto em 2026-12-18. Os mesmos itens estão no [projeto Paprika roadmap](https://github.com/users/leonardo-moraes360/projects/1), com uma vista Roadmap.

## Agora: refinamentos 1.x, assinatura/OTA do desktop e UX do canvas (sem breaking change)

A `v1.7.0` saiu em 2026-12-17 com reordenação de páginas no workspace (PAP-A-225), **Configurações › Fontes** e inspetor de glifos OpenType (PAP-A-226), fontes no Design System e seletor no workspace (PAP-A-227), correção do delta em páginas parciais (PAP-A-210), renderizador de canvas em GPU nativa Vulkan opcional no Linux (ADR 0026) e melhorias nos menus do app Desktop e prévias do Design System (#647, #649, #653). Logo após a `v1.7.0`, a trilha principal de **Overview e organização de workspaces** também entrou na `main` (Favoritos, Recentes `lastOpenedAt`, filtro segmentado e ordem do menu no #657; mover para projetos com arrastar-e-soltar, seleção múltipla, desfazer e seletor ao criar no #658; **Importar…** atômico no Overview, `?workspaceId=` em `/api/screenshot` e `/api/svg`, e cards de workspace **Danificado** + recuperação do JSON bruto no #660; veja o [changelog](CHANGELOG.md)). Todo o backlog P0/P1/P2 está fechado; o trabalho segue nas trilhas P3 compatíveis com 1.x da [ordem de prioridade pós-1.7](backlog.md#ordem-de-prioridade-pós-17-2026-12-18):

- **Assinatura do app desktop e atualizações OTA assinadas:** fluxo OTA assinado com `tauri-plugin-updater`, fallback manual honesto e publicação de manifestos com `TAURI_SIGNING_PRIVATE_KEY` (PAP-A-161, PR #661), além de certificados de assinatura/notarização por plataforma, Windows ARM, tap do Homebrew e winget (PAP-A-141).
- **UX do canvas e inspetor (design-first):** operações booleanas na UI (`combine_paths`, PAP-A-094), `flex-grow` no `htmlImport` + controle de `layoutGrow` no inspetor (PAP-A-053, PAP-A-054), modo foco (ocultar UI), duplicar arrastando com modificador, passo de nudge configurável, painel de cores da seleção e botão de Código no replay de construção (PAP-A-090).

## Próximo (1.x)

- **Ergonomia do MCP e desempenho:** cache de serialização do snapshot por `(workspace, version)` (PAP-A-074), re-renderizações e long task na árvore de camadas com 5.000 nós (PAP-A-085), grade/contact sheet e SVG no `structuredContent` do `export_image` (PAP-A-046, PAP-A-048), ordem dos filhos em respostas estruturais (PAP-A-030), pinos relacionados com recorte (PAP-A-044) e sugestões de `lintIgnore` (PAP-A-050).
- **Estilo avançado, materiais e continuação da pixel art:** modos de mesclagem, múltiplos preenchimentos por nó (PAP-A-102), preenchimentos de imagem/padrão/ruído (PAP-A-103), ADR de perspectiva 3D (PAP-A-104), eixos de fontes variáveis e recursos OpenType, e ferramentas pós-MVP de pixel art (seleção/laço, simetria, dithering, export `.ase`, PAP-A-116).
- **Polimento opcional do Overview e infra:** cabeçalho superior do overview (PAP-A-076), identidade local sem `--login` (PAP-A-081), refinamentos de Docker/CI (PAP-A-091) e runner GPU opcional para `test:gpu` na CI (PAP-A-106).

## Depois

- **2.0 (breaking):** remoção de aliases MCP deprecados (`label`, nomes legados das ferramentas consolidadas) e avaliação de cópias preguiçosas de componentes quando justificado.

## Como esta página muda

A ordem vem da [ordem de prioridade do backlog](backlog.md#ordem-de-prioridade-pós-17-2026-12-18). Quando o backlog é repriorizado, esta página muda no mesmo pull request, e os itens do projeto são atualizados junto. Ideias e bugs entram pelas [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
