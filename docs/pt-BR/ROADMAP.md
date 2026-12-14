[🇺🇸 English](../../ROADMAP.md) | 🇧🇷 Português

# Roadmap

Para onde o Paprika vai, em três horizontes. Esta página é a versão curta: cada linha aponta para o [backlog](backlog.md), que tem o escopo, as fatias e o status. As releases são feitas à mão, só com o ok do mantenedor, por isso não há datas aqui. Revisto em 2026-12-14. Os mesmos itens estão no [projeto Paprika roadmap](https://github.com/users/leonardo-moraes360/projects/1), com uma vista Roadmap.

## Agora: precisão no canvas e demos interativos na 1.x (sem breaking change)

A `v1.3.0` saiu em 2026-12-14 com tokens de movimento e micro-interações no canvas (PAP-A-162..164), chat no canvas e no modo time (PAP-A-157..160), rodadas de verificação visual + relatório sobreposto no canvas (PAP-A-153) e custo de escrita proporcional no servidor com orçamentos enforçados (PAP-A-060) (veja o [changelog](CHANGELOG.md)). O trabalho segue em fatias compatíveis com 1.x na [ordem de prioridade pós-1.0](backlog.md#ordem-de-prioridade-pós-10-2026-12-11):

- **Precisão e criação no canvas:** pontos de encaixe inteligentes e guias de alinhamento/espaçamento (PAP-A-219), trava de proporção ao criar e redimensionar (PAP-A-220) e aros de dispositivo trocáveis por frame para demos desktop, notebook e mobile (PAP-A-107).
- **Fluxos interativos e preview de animações:** frames interativos e modo demo clicável (PAP-A-221), além de criação e preview de animações de telas e fluxos no canvas (PAP-A-222).

## Próximo (1.x)

- **App desktop e atualizações:** o app Tauri (ADR 0017, aceito) com sidecars embutidos, atualização assinada e volta à versão anterior ([seção AH](backlog.md#ah-app-desktop-com-tauri-2026-12-03), PAP-A-161).

## Depois

- **Todo o resto marcado P3** no [backlog](backlog.md): pendências do overview, ergonomia do MCP, desempenho, estilo, tipografia e continuações da pixel art.

## Como esta página muda

A ordem vem da [ordem de prioridade do backlog](backlog.md#ordem-de-prioridade-pós-10-2026-12-11). Quando o backlog é repriorizado, esta página muda no mesmo pull request, e os itens do projeto são atualizados junto. Ideias e bugs entram pelas [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
