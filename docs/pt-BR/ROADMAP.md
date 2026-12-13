[🇺🇸 English](../../ROADMAP.md) | 🇧🇷 Português

# Roadmap

Para onde o Paprika vai, em três horizontes. Esta página é a versão curta: cada linha aponta para o [backlog](backlog.md), que tem o escopo, as fatias e o status. As releases são feitas à mão, só com o ok do mantenedor, por isso não há datas aqui. Revisto em 2026-12-13. Os mesmos itens estão no [projeto Paprika roadmap](https://github.com/users/leonardo-moraes360/projects/1), com uma vista Roadmap.

## Agora: colaboração e verificação na 1.x (sem breaking change)

A `v1.2.0` saiu em 2026-12-13 com pesquisa de páginas e camadas no canvas (PAP-A-213), ergonomia de agentes no MCP (PAP-A-214..217), compositor de comentários com referências externas (PAP-A-218), métricas reais de fonte além da Inter (PAP-A-133), fontes no workspace e embutimento/contornos em código, SVG e PDF (PAP-A-154..156) e verificação visual adversarial (PAP-A-150..152) (veja o [changelog](CHANGELOG.md)). O trabalho segue em fatias compatíveis com 1.x na [ordem de prioridade pós-1.0](backlog.md#ordem-de-prioridade-pós-10-2026-12-11):

- **Chat no canvas:** um canal do workspace para pessoas e para os agentes conectados pelo MCP; sem modelo nem chave de API dentro do Paprika (PAP-A-157..159).
- **Rodadas de verificação visual e relatório no canvas:** acompanhar rodadas e inspecionar diffs de aprovação/reprovação direto no workspace (PAP-A-153).

## Próximo (1.x)

- **Custo de escrita:** o que sobra do custo de escrita no servidor dentro da compatibilidade 1.x (PAP-A-060).
- **Modo time para as novidades:** chat pelo sync do time (PAP-A-160; bibliotecas já entraram no PAP-A-149).

## Depois

- **App desktop e atualizações:** o app Tauri (ADR 0017, aceito) com sidecars embutidos, atualização assinada e volta à versão anterior ([seção AH](backlog.md#ah-app-desktop-com-tauri-2026-12-03), PAP-A-161).
- **Movimento:** tokens de movimento e animações na interface do app, respeitando o movimento reduzido (PAP-A-162..164).
- **Todo o resto marcado P3** no [backlog](backlog.md): pendências do overview, ergonomia do MCP, desempenho, estilo, tipografia e continuações da pixel art.

## Como esta página muda

A ordem vem da [ordem de prioridade do backlog](backlog.md#ordem-de-prioridade-pós-10-2026-12-11). Quando o backlog é repriorizado, esta página muda no mesmo pull request, e os itens do projeto são atualizados junto. Ideias e bugs entram pelas [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
