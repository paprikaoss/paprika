[🇺🇸 English](../../ROADMAP.md) | 🇧🇷 Português

# Roadmap

Para onde o Paprika vai, em três horizontes. Esta página é a versão curta: cada linha aponta para o [backlog](backlog.md), que tem o escopo, as fatias e o status. As releases são feitas à mão, só com o ok do mantenedor, por isso não há datas aqui. Revisto em 2026-12-15. Os mesmos itens estão no [projeto Paprika roadmap](https://github.com/users/leonardo-moraes360/projects/1), com uma vista Roadmap.

## Agora: app desktop e atualizações assinadas na 1.x (sem breaking change)

A `v1.4.0` saiu em 2026-12-15 com pontos de encaixe inteligentes e guias de alinhamento/espaçamento (PAP-A-219), trava de proporção (PAP-A-220), presets de tela e aros de dispositivo embutidos + personalizados pelo usuário (PAP-A-107, PAP-A-223), fluxos interativos e modo Apresentar / Demo (PAP-A-221) e construção/preview ao vivo de animações de telas e fluxos com timeline no canvas e `smart-animate` (PAP-A-222) (veja o [changelog](CHANGELOG.md)). O trabalho segue em fatias compatíveis com 1.x na [ordem de prioridade pós-1.0](backlog.md#ordem-de-prioridade-pós-10-2026-12-11):

- **App desktop e atualizações:** o app Tauri (ADR 0017, aceito) com sidecars embutidos, atualização assinada e volta à versão anterior ([seção AH](backlog.md#ah-app-desktop-com-tauri-2026-12-03), PAP-A-161).

## Próximo (1.x)

- **Refinamentos P3 de canvas, overview, MCP e tipografia:** pendências do overview, ergonomia do MCP, desempenho, estilo, tipografia e continuações da pixel art ([backlog](backlog.md)).

## Depois

- **2.0 (breaking):** remoção de aliases MCP deprecados e avaliação de cópias preguiçosas de componentes quando justificado.

## Como esta página muda

A ordem vem da [ordem de prioridade do backlog](backlog.md#ordem-de-prioridade-pós-10-2026-12-11). Quando o backlog é repriorizado, esta página muda no mesmo pull request, e os itens do projeto são atualizados junto. Ideias e bugs entram pelas [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
