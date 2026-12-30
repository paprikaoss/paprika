[🇺🇸 English](../../README.md) | 🇧🇷 Português

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="../en-US/brand/lockup-light.svg">
    <img src="../en-US/brand/lockup.svg" alt="Paprika" width="360">
  </picture>
</p>

<p align="center"><em>Jogue um pouco de tempero</em> · <a href="https://paprikaspice.org/pt-BR/">paprikaspice.org</a> · <a href="https://x.com/paprikaoss">@paprikaoss no X</a> · <a href="https://www.youtube.com/@paprikaoss">YouTube</a></p>

<div align="center">

[![Versão mais recente](https://img.shields.io/github/v/release/paprikaoss/paprika?sort=semver&label=release&style=flat)](https://github.com/paprikaoss/paprika/releases/latest)
[![Licença MIT](https://img.shields.io/github/license/paprikaoss/paprika?style=flat)](../../LICENSE)
[![Imagem Docker no GHCR](https://img.shields.io/badge/ghcr.io-paprikaoss%2Fpaprika-2496ED?logo=docker&logoColor=white&style=flat)](https://github.com/paprikaoss/paprika/pkgs/container/paprika)
[![Downloads no Docker Hub](https://img.shields.io/docker/pulls/paprikaoss/paprika?logo=docker&logoColor=white&style=flat)](https://hub.docker.com/r/paprikaoss/paprika)
[![Siga @paprikaoss no X](https://img.shields.io/badge/X-%40paprikaoss-000000?logo=x&logoColor=white&style=flat)](https://x.com/paprikaoss)
[![Inscreva-se em @paprikaoss no YouTube](https://img.shields.io/badge/YouTube-%40paprikaoss-FF0000?logo=youtube&logoColor=white&style=flat)](https://www.youtube.com/@paprikaoss)
<br>
[![Verificações de segurança na main](https://img.shields.io/github/actions/workflow/status/paprikaoss/paprika/main-health.yml?branch=main&label=security%20checks&logo=github&style=flat)](https://github.com/paprikaoss/paprika/actions/workflows/main-health.yml)
[![Quality gate do SonarCloud](https://img.shields.io/sonar/quality_gate/leonardo-moraes360_paprika?server=https%3A%2F%2Fsonarcloud.io&label=SonarCloud&logo=sonarcloud&style=flat)](https://sonarcloud.io/summary/new_code?id=leonardo-moraes360_paprika)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/paprikaoss/paprika/badge)](https://scorecard.dev/viewer/?uri=github.com/paprikaoss/paprika)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/18101/badge)](https://www.bestpractices.dev/projects/18101)
<br>
[![Paprika MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/leonardo-moraes360/paprika/badges/score.svg)](https://glama.ai/mcp/servers/leonardo-moraes360/paprika)
[![M8ven Score](https://m8ven.ai/badge/mcp/leonardo-moraes360-paprika-9m2u9f)](https://m8ven.ai/mcp/leonardo-moraes360-paprika-9m2u9f?s=readme)

</div>

<p align="center"><img src="../en-US/assets/paprika-window.png" alt="Editor do Paprika aberto no workspace padrão, paprika: camadas à esquerda, o frame de capa do workspace no canvas, painel do workspace à direita" width="900"></p>

# Paprika

**Uma ferramenta de design em que você e o seu agente de IA desenham juntos.**

Você abre um canvas no navegador. O seu agente (o Claude Code, ou qualquer outro agente que fale [MCP](https://modelcontextprotocol.io)) ganha um conjunto de ferramentas próprio para criar telas, componentes e diagramas nesse mesmo canvas. Você vê o cursor dele se mexendo enquanto ele trabalha, ajusta o que quiser com as próprias mãos e desfaz qualquer coisa que um dos dois tenha feito.

Tudo roda no seu computador. Não tem conta para criar, não tem limite de uso e nenhum serviço na nuvem guarda os seus designs.

## Por que você pode gostar

- **O seu agente desenha, não só escreve código.** Peça uma tela de login, um fluxograma ou um conjunto de ícones e veja aparecer.
- **Você continua no controle.** Você vê o que o agente está mexendo na hora, e os dois dividem o mesmo histórico: Ctrl+Z desfaz a sua última mudança, e o painel de histórico desfaz qualquer passo, seu ou do agente.
- **O agente confere o próprio trabalho.** Ele tira screenshots e verifica contraste de cores, texto que não cabe e tokens de design faltando antes de dizer que terminou.
- **Do design ao código.** Um frame é exportado como HTML, React, Tailwind, CSS Modules, Angular, Svelte ou SVG, e como PNG, JPEG, WebP, AVIF ou PDF.
- **Continua sendo seu.** Os designs ficam num banco de dados local e podem ser exportados para um arquivo simples que você guarda no git.

## Começando

### App desktop (mais rápido)

Baixe o app desktop para Linux (`.deb`, AppImage), macOS (Apple Silicon / Intel `.dmg`) ou Windows (`.exe`) em **[paprikaspice.org/pt-BR/downloads](https://paprikaspice.org/pt-BR/downloads/)** (ou na [última release no GitHub](https://github.com/paprikaoss/paprika/releases/latest)). Ele já inclui o servidor, o `paprika-render` (screenshots e exportação raster/PDF) e o `paprika-sync` (modo time P2P e Explorar) com login local e criptografia em repouso.

### Docker (um comando, sem compilar)

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:latest
```

Também publicada no Docker Hub (`paprikaoss/paprika:latest`, `linux/amd64` e `linux/arm64`). Quando subir:

1. No Docker, rode `docker exec paprika /app/paprika setup-link` e abra o link exibido no navegador para criar a senha do dono (no app desktop, basta abrir o app). Dê um clique duplo num workspace para abrir o canvas.
2. Clique em **Conectar agente** no app (ou **Configurações › Agentes**) para criar um token por agente com escopo (`ppk_…`) e copiar a configuração pronta para Claude Code, Cursor, Codex, VS Code ou qualquer cliente MCP — ou rode:

   ```bash
   claude mcp add --transport http paprika http://localhost:4777/mcp \
     --header "Authorization: Bearer $PAPRIKA_AGENT_TOKEN"
   ```

3. Peça alguma coisa ao agente, como *"Use o Paprika para desenhar uma tela de cadastro para o app de uma cafeteria."*

Os designs ficam guardados na pasta de dados do app ou no volume `paprika-data` do Docker, sobrevivendo a reinícios e atualizações.

A documentação completa está em [paprikaspice.org/docs/pt-BR](https://paprikaspice.org/docs/pt-BR/). Prefere compilar localmente com Docker Compose ou rodar do código-fonte? Veja [Instalar o Paprika](instalar.md) e [como rodar sem Docker](desenvolvimento.md#rodar-sem-docker).

### Ou deixe o seu agente fazer o setup

Cole este prompt no seu agente (funciona melhor num que consiga rodar comandos no terminal, como o Claude Code):

```text
Por favor, configure o Paprika para mim, uma ferramenta de design local para
agentes de IA (https://github.com/paprikaoss/paprika).

1. Confira se o Docker está instalado e rodando. Se não estiver, pare e me diga
   como instalar (ou me aponte para https://paprikaspice.org/pt-BR/downloads/
   para o app desktop); não instale nada sem me perguntar antes.
2. Suba o Paprika usando a imagem publicada:
   docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:latest
3. Espere até http://localhost:4777/api/health responder, rode
   `docker exec paprika /app/paprika setup-link` e me mostre o link impresso
   para eu criar a senha do dono no navegador e gerar um token de agente em
   Configurações › Agentes (exportando em PAPRIKA_AGENT_TOKEN).
4. Adicione o Paprika a você mesmo como servidor MCP por HTTP em
   http://localhost:4777/mcp com o token bearer. No Claude Code:
   claude mcp add --transport http paprika http://localhost:4777/mcp --header "Authorization: Bearer $PAPRIKA_AGENT_TOKEN"
   Se precisar reiniciar ou abrir uma sessão nova para ver as ferramentas,
   me avise.
5. Quando as ferramentas aparecerem, chame `get_design_guide` com
   `language: "pt-BR"` e desenhe um pequeno frame de boas-vindas no canvas
   para eu ver funcionando.

Se algo falhar, me mostre o erro e o que você sugere. Mantenha a porta 4777 no
host: o servidor só aceita essa porta.
```

## O que dá para fazer

- Organizar os designs em **workspaces**, cada um com as próprias páginas, busca (`Ctrl/Cmd+K`) e uma capa na tela inicial.
- Desenhar frames, formas, texto, imagens e **vetores livres** com guias de snap inteligente, trava de proporção e **fontes customizadas no workspace** (TTF/OTF/WOFF/WOFF2).
- Criar **componentes** e reutilizá-los como instâncias; trocar entre **tema claro e escuro** com tokens de design.
- Montar **protótipos interativos e animações**: fluxos clicáveis, overlays, troca de variantes, timeline de keyframes (`Shift+A`), `smart-animate`, modo **Apresentar / Demo** (`Shift+P`) e **molduras de dispositivo** integradas ou customizadas.
- Fazer **diagramas**: caixas, decisões, notas adesivas e setas que acompanham as formas.
- Colar SVG ou HTML de qualquer lugar e receber camadas editáveis; exportar frames para HTML, React, Tailwind, CSS Modules, Angular, Svelte, SVG, PNG, JPEG, WebP, AVIF e PDF.
- Compartilhar componentes por **bibliotecas** versionadas, dar ao workspace um **design system** conferido pelo `lint_design` (25 checagens) e, opcionalmente, compartilhar ou descobrir bibliotecas pelo **Explorar** e pela **Federação**.
- Desenhar e animar **pixel art**: sprites com camadas, frames, paleta, rigging, auditoria determinística de animação e importação do Aseprite.
- Colaborar com **cada agente conectado** por cursores ao vivo, **chat no canvas** (`Shift+C`), comentários com referências de imagens/links (`I`) e **verificação visual** (`paprika verify`).
- Trabalhar **em time sem servidor**: gerencie times em **Configurações › Time** (`Ctrl+,`) ou com `paprika serve --team` para conectar o Paprika e os agentes de cada pessoa peer to peer (Iroh + CRDT Loro), com papéis, compartilhamento por workspace, chat sincronizado, cursores de membros ao vivo e convite por link ou QR ([Sincronização de time](sincronizacao-time.md)).
- Proteger seus dados por padrão com **login do dono, criptografia em repouso (SQLite Adiantum), 2FA opcional, tokens por agente com escopo (`ppk_…`) e backups criptografados com `age`**.

A lista completa de ferramentas e atalhos está em [Usando o canvas](canvas.md).

## Para saber mais

| Se você quer… | Leia |
|---|---|
| Instalar desktop ou Docker, ou conectar um agente | [Instalar o Paprika](instalar.md) · [Downloads](https://paprikaspice.org/pt-BR/downloads/) · [Conectar o seu agente](conectar-agente.md) |
| Aprender o canvas, os atalhos e os diagramas | [Usando o canvas](canvas.md) |
| Conectar um agente, ver todas as ferramentas MCP e o formato do arquivo | [Agentes e MCP](mcp.md) |
| Rodar com Docker: importar, exportar, backup, portas | [Docker](docker.md) |
| Compilar a partir do código, rodar os testes, contribuir com código | [Desenvolvimento](desenvolvimento.md) · [CI](ci.md) · [Desempenho](desempenho.md) |
| Entender como ele é construído | [Arquitetura](arquitetura.md) · [Servidor Go](../../server/README.pt-BR.md) · [Decisões (ADRs)](adr/) |
| Conferir uma tela contra o board aprovado | [Verificação visual](verificacao-visual.md) |
| Ver o que o MCP de outro agente ensinou sobre o nosso | [Estudo de MCP: Paper 0.5.19](research/paper-mcp-0.5.19.md) |
| Ver o que está planejado | [Roadmap](ROADMAP.md) · [Backlog](backlog.md) |
| Acompanhar novidades, demos e lançamentos | [@paprikaoss no X](https://x.com/paprikaoss) · [@paprikaoss no YouTube](https://www.youtube.com/@paprikaoss) |

## Bom saber

- O Paprika só escuta em `localhost` por padrão e sempre protege seus dados com login do dono, banco SQLite cifrado (VFS Adiantum), 2FA opcional, tokens por agente com escopo (`ppk_…`) e backups cifrados com `age` ([primeira configuração](docker.md#primeira-configuração), [atualizando para a v2.0](atualizando-v2.md)). Mesmo assim, não o exponha numa rede em que você não confia.
- Screenshots e exportação de imagem/PDF são desenhados pelo sidecar `paprika-render` do próprio Paprika, incluído tanto no app desktop quanto na imagem Docker; não precisa de navegador.
- Achou um problema de segurança? Reporte de forma privada, como explica o [docs/pt-BR/SECURITY.md](SECURITY.md), e não numa issue pública.
- Assinatura dos builds desktop e garantias de privacidade: [Política de assinatura de código](politica-assinatura-codigo.md).
- O que funciona com teclado, leitor de tela e movimento reduzido, o que ainda falta e como reportar um problema de acessibilidade: [docs/pt-BR/ACCESSIBILITY.md](ACCESSIBILITY.md).

## Como contribuir

Ideias, relatos de bug e pull requests são bem-vindos. Comece pelo [docs/pt-BR/CONTRIBUTING.md](CONTRIBUTING.md); todo mundo que participa segue o [Código de Conduta](CODE_OF_CONDUCT.md).

O Paprika é um projeto original. O Paper (paper.design) foi apenas referência de conceito ("canvas em HTML/CSS conectado a agentes"); nenhum código, asset ou comportamento foi copiado ou obtido por engenharia reversa.

## Apoie o Paprika

O Paprika é gratuito e vai continuar sendo. Se ele te ajuda, você pode apoiar o desenvolvimento pelo [GitHub Sponsors](https://github.com/sponsors/leonardo-moraes360) ou pelo botão **Sponsor** no topo deste repositório.

A hospedagem de imagens no Docker Hub é apoiada pelo [Docker-Sponsored Open Source Program](https://www.docker.com/community/open-source/application/) (sem limite de taxa para pulls anônimos em [`paprikaoss/paprika`](https://hub.docker.com/r/paprikaoss/paprika)).

## Licença

[MIT](../../LICENSE)
