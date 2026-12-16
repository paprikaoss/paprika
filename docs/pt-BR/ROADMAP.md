[🇺🇸 English](../../ROADMAP.md) | 🇧🇷 Português

# Roadmap

Para onde o Paprika vai, em três horizontes. Esta página é a versão curta: cada linha aponta para o [backlog](backlog.md), que tem o escopo, as fatias e o status. As releases são feitas à mão, só com o ok do mantenedor, por isso não há datas aqui. Revisto em 2026-12-16. Os mesmos itens estão no [projeto Paprika roadmap](https://github.com/users/leonardo-moraes360/projects/1), com uma vista Roadmap.

## Agora: refinamentos 1.x, assinatura e fatias P3 (sem breaking change)

A `v1.5.0` saiu em 2026-12-16 com sidecars desktop embutidos (`paprika-render` + `paprika-sync`, PAP-A-136), telas desktop com marca oficial, menu nativo do SO, canais Estável/Beta, backups versionados de pré-atualização e rollback automático no startup (PAP-A-137, PAP-A-138, PAP-A-161), e suítes Playwright WebKit (paridade, E2E e perf) + `apps/desktop/scripts/perf.mjs` (PAP-A-140) (veja o [changelog](CHANGELOG.md)). O trabalho segue em fatias compatíveis com 1.x na [ordem de prioridade pós-1.0](backlog.md#ordem-de-prioridade-pós-10-2026-12-11):

- **Assinatura do app desktop e chaves externas do atualizador:** provisionar `TAURI_SIGNING_PRIVATE_KEY` para manifestos assinados (PAP-A-161) e certificados de assinatura/notarização por plataforma + tap do Homebrew / winget (PAP-A-141).

## Próximo (1.x)

- **Refinamentos P3 de canvas, overview, MCP e tipografia:** pendências do overview, ergonomia do MCP, desempenho, estilo, tipografia e continuações da pixel art ([backlog](backlog.md)).

## Depois

- **2.0 (breaking):** remoção de aliases MCP deprecados e avaliação de cópias preguiçosas de componentes quando justificado.

## Como esta página muda

A ordem vem da [ordem de prioridade do backlog](backlog.md#ordem-de-prioridade-pós-10-2026-12-11). Quando o backlog é repriorizado, esta página muda no mesmo pull request, e os itens do projeto são atualizados junto. Ideias e bugs entram pelas [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
