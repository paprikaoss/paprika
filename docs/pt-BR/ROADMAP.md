[🇺🇸 English](../../ROADMAP.md) | 🇧🇷 Português

# Roadmap

Para onde o Paprika vai, em três horizontes. Esta página é a versão curta: cada linha aponta para o [backlog](backlog.md), que tem o escopo, as fatias e o status. As releases são feitas à mão, só com o ok do mantenedor, por isso não há datas aqui. Revisto em 2026-12-17. Os mesmos itens estão no [projeto Paprika roadmap](https://github.com/users/leonardo-moraes360/projects/1), com uma vista Roadmap.

## Agora: refinamentos 1.x, assinatura do desktop e trilhas P3 (sem breaking change)

A `v1.6.0` saiu em 2026-12-17 com barra de janela unificada com a marca Paprika no Linux, Windows e macOS (#632), Inter desenhada pelo shaping HarfBuzz em Go no `paprika-render` (PAP-A-134), cels de sprite por linha no SQLite com `spriteStrokeMs <= 50 ms` imposto (PAP-A-124), senha + 2FA na CLI com reuso de sessão por ciclo de destravamento (PAP-A-224), correções WebKit sob zoom (#633) e builds de release desktop mais rápidos (#629) — somando-se às entregas de `v1.1`–`v1.5` (busca de páginas/camadas, verificação visual adversarial, fontes nos exports, chat no canvas e no modo time, tokens de movimento, snap inteligente, trava de proporção, fluxos interativos/modo Apresentar, animações de frame, aros personalizados e o app desktop Tauri; veja o [changelog](CHANGELOG.md)). O trabalho segue em trilhas compatíveis com 1.x na [ordem de prioridade pós-1.6](backlog.md#ordem-de-prioridade-pós-16-2026-12-17):

- **Assinatura do app desktop e chaves externas do atualizador:** provisionar `TAURI_SIGNING_PRIVATE_KEY` para manifestos assinados (PAP-A-161) e certificados de assinatura/notarização por plataforma + tap do Homebrew / winget (PAP-A-141).
- **Overview e organização de workspaces (design-first):** cabeçalho do overview com versão/MCP/time (PAP-A-076), Recentes e Favoritos (`lastOpenedAt`, flag e filtro de favoritos, PAP-A-077..079), mover para projetos com arrastar-e-soltar e seleção múltipla (PAP-A-098) e pendências do overview (PAP-A-080..084).

## Próximo (1.x)

- **UX do canvas e inspetor (design-first):** operações booleanas na UI (`combine_paths`, PAP-A-094), controle de `layoutGrow` no inspetor + `flex-grow` no `htmlImport` (PAP-A-053, PAP-A-054), modo foco (ocultar UI) e duplicar arrastando com modificador.
- **Ergonomia do MCP e desempenho do servidor:** cache de serialização do snapshot por `(workspace, version)` (PAP-A-074), grade/contact sheet e SVG no `structuredContent` do `export_image` (PAP-A-046, PAP-A-048), ordem dos filhos em respostas estruturais (PAP-A-030), pinos relacionados com recorte (PAP-A-044) e sugestões de `lintIgnore` (PAP-A-050).
- **Estilo avançado, materiais e continuação da pixel art:** modos de mesclagem, múltiplos preenchimentos por nó (PAP-A-102), preenchimentos de imagem/padrão/ruído (PAP-A-103), ADR de perspectiva 3D (PAP-A-104) e ferramentas pós-MVP de pixel art (seleção/laço, simetria, dithering, export `.ase`, PAP-A-116).

## Depois

- **2.0 (breaking):** remoção de aliases MCP deprecados (`label`, nomes legados das ferramentas consolidadas) e avaliação de cópias preguiçosas de componentes quando justificado.

## Como esta página muda

A ordem vem da [ordem de prioridade do backlog](backlog.md#ordem-de-prioridade-pós-16-2026-12-17). Quando o backlog é repriorizado, esta página muda no mesmo pull request, e os itens do projeto são atualizados junto. Ideias e bugs entram pelas [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
