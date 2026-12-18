[🇺🇸 English](../../ROADMAP.md) | 🇧🇷 Português

# Roadmap

Para onde o Paprika vai, em três horizontes. Esta página é a versão curta: cada linha aponta para o [backlog](backlog.md), que tem o escopo, as fatias e o status. As releases são feitas à mão, só com o ok do mantenedor, por isso não há datas aqui. Revisto em 2026-12-18. Os mesmos itens estão no [projeto Paprika roadmap](https://github.com/users/leonardo-moraes360/projects/1), com uma vista Roadmap.

## Agora: refinamentos 2.x, assinatura/OTA do desktop e ergonomia do MCP

A `v2.0.0` saiu em 2026-12-18 sem feature flags de produto (ADR 0028), com login do dono e criptografia em repouso (SQLite Adiantum) obrigatórios, tokens por agente com escopo (`ppk_…`), configurações 100% via UI para Comunidade (Explorar e Federação) / Web Fonts / Atualizações, renderizador automático no canvas (`Vulkan Linux → WebGPU → DOM`) com Modo de compatibilidade (DOM), gerenciamento de time em Configurações › Time, SDK oficial de MCP em Go (ADR 0027) e 100% dos budgets de desempenho enforced (veja o [changelog](CHANGELOG.md) e [atualizando para a v2.0](atualizando-v2.md)). O trabalho segue nas trilhas compatíveis com 2.x do [backlog](backlog.md):

- **Assinatura do app desktop e chaves externas do atualizador:** provisionar `TAURI_SIGNING_PRIVATE_KEY` para manifestos assinados (PAP-A-161), além de certificados de assinatura/notarização por plataforma, Windows ARM, tap do Homebrew e winget (PAP-A-141).
- **Ergonomia do MCP e desempenho:** cache de serialização do snapshot por `(workspace, version)` (PAP-A-074), re-renderizações e long task na árvore de camadas com 5.000 nós (PAP-A-085), grade/contact sheet e SVG no `structuredContent` do `export_image` (PAP-A-046, PAP-A-048), ordem dos filhos em respostas estruturais (PAP-A-030), pinos relacionados com recorte (PAP-A-044) e sugestões de `lintIgnore` (PAP-A-050).

## Próximo (2.x)

- **Estilo avançado, materiais e continuação da pixel art:** modos de mesclagem, múltiplos preenchimentos por nó (PAP-A-102), preenchimentos de imagem/padrão/ruído (PAP-A-103), ADR de perspectiva 3D (PAP-A-104), eixos de fontes variáveis e recursos OpenType, e ferramentas pós-MVP de pixel art (seleção/laço, simetria, dithering, export `.ase`, PAP-A-116).
- **Polimento opcional do Overview e infra:** cabeçalho superior do overview (PAP-A-076), refinamentos de Docker/CI (PAP-A-091) e runner GPU opcional para `test:gpu` na CI (PAP-A-106).

## Depois

- **3.0 (breaking):** remoção dos aliases ocultos restantes de ferramentas MCP consolidadas e avaliação de cópias preguiçosas de componentes quando justificado.

## Como esta página muda

A ordem vem da [ordem de prioridade do backlog](backlog.md#ordem-de-prioridade-pós-17-2026-12-18). Quando o backlog é repriorizado, esta página muda no mesmo pull request, e os itens do projeto são atualizados junto. Ideias e bugs entram pelas [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
