[🇺🇸 English](../../README.md) | 🇧🇷 Português

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="../en-US/brand/lockup-light.svg">
    <img src="../en-US/brand/lockup.svg" alt="Paprika" width="360">
  </picture>
</p>

<p align="center"><em>Jogue um pouco de tempero</em> · <a href="https://paprikaspice.org/pt-BR/">paprikaspice.org</a></p>

<div align="center">

[![Versão mais recente](https://img.shields.io/github/v/release/paprikaoss/paprika?sort=semver&label=release)](https://github.com/paprikaoss/paprika/releases/latest)
[![Licença MIT](https://img.shields.io/github/license/paprikaoss/paprika)](../../LICENSE)
<br>
[![Versão do Go](https://img.shields.io/github/go-mod/go-version/paprikaoss/paprika?filename=server%2Fgo.mod&logo=go&logoColor=white)](../../server/go.mod)
[![Versão do TypeScript](https://img.shields.io/github/package-json/dependency-version/paprikaoss/paprika/dev/typescript?logo=typescript&logoColor=white)](../../package.json)
[![Versão do Rust](https://img.shields.io/badge/rust-1.100%20%C2%B7%20edition%202024-CE422B?logo=rust&logoColor=white)](../../Dockerfile)
<br>
[![Imagem Docker no GHCR](https://img.shields.io/badge/ghcr.io-paprikaoss%2Fpaprika-2496ED?logo=docker&logoColor=white)](https://github.com/paprikaoss/paprika/pkgs/container/paprika)
[![Imagem no Docker Hub](https://img.shields.io/docker/v/paprikaoss/paprika?sort=semver&logo=docker&logoColor=white&label=docker%20hub)](https://hub.docker.com/r/paprikaoss/paprika)
[![Downloads no Docker Hub](https://img.shields.io/docker/pulls/paprikaoss/paprika?logo=docker&logoColor=white)](https://hub.docker.com/r/paprikaoss/paprika)
<br>
[![CodeQL e govulncheck na main](https://img.shields.io/github/actions/workflow/status/paprikaoss/paprika/main-health.yml?branch=main&label=CodeQL%20%C2%B7%20govulncheck&logo=github)](https://github.com/paprikaoss/paprika/actions/workflows/main-health.yml)
[![Quality gate do SonarCloud](https://img.shields.io/sonar/quality_gate/leonardo-moraes360_paprika?server=https%3A%2F%2Fsonarcloud.io&logo=sonarcloud)](https://sonarcloud.io/summary/new_code?id=leonardo-moraes360_paprika)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/paprikaoss/paprika/badge)](https://scorecard.dev/viewer/?uri=github.com/paprikaoss/paprika)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/18101/badge)](https://www.bestpractices.dev/projects/18101)
<br>
[![M8ven Score](https://m8ven.ai/badge/mcp/leonardo-moraes360-paprika-9m2u9f)](https://m8ven.ai/mcp/leonardo-moraes360-paprika-9m2u9f?s=readme)
[![Paprika MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/leonardo-moraes360/paprika/badges/score.svg)](https://glama.ai/mcp/servers/leonardo-moraes360/paprika)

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

Você precisa do [Docker](https://docs.docker.com/get-docker/). Depois, num terminal:

```bash
git clone https://github.com/paprikaoss/paprika.git
cd paprika
docker compose up -d --build
```

O primeiro build leva alguns minutos. Quando terminar:

1. Abra **http://localhost:4777** no navegador. Você verá os seus workspaces; dê um clique duplo num deles para abrir o canvas.
2. Conecte o seu agente em **http://localhost:4777/mcp**. No Claude Code:

   ```bash
   claude mcp add --transport http paprika http://localhost:4777/mcp
   ```

   Outros agentes: adicione um servidor MCP do tipo "HTTP" (às vezes chamado de "streamable HTTP") com esse endereço.
3. Peça alguma coisa ao agente, como *"Use o Paprika para desenhar uma tela de cadastro para o app de uma cafeteria."*

Os designs ficam guardados num volume do Docker e sobrevivem a reinícios. `docker compose down` para o Paprika; `docker compose up -d` sobe de novo.

A documentação completa também está em [paprikaspice.org/docs/pt-BR](https://paprikaspice.org/docs/pt-BR/).

Prefere pular o build? Cada lançamento é publicado como imagem pronta ([instalar sem montar](instalar.md#sem-montar)). Um app desktop para Linux, macOS e Windows está em prévia ([app desktop](instalar.md#app-desktop-prévia)). Prefere não usar Docker? Veja [como rodar sem Docker](desenvolvimento.md#rodar-sem-docker).

### Ou deixe o seu agente fazer o setup

Cole este prompt no seu agente (funciona melhor num que consiga rodar comandos no terminal, como o Claude Code):

```text
Por favor, configure o Paprika para mim, uma ferramenta de design local para
agentes de IA (https://github.com/paprikaoss/paprika).

1. Confira se o Docker e o Docker Compose estão instalados e rodando. Se não
   estiverem, pare e me diga como instalar; não instale nada sem me perguntar
   antes.
2. Clone o repositório numa pasta que eu escolher (me pergunte; o padrão é
   ~/paprika) e rode `docker compose up -d --build` dentro dela. O primeiro
   build pode levar alguns minutos.
3. Espere até http://localhost:4777/api/workspaces responder e então me diga
   para abrir http://localhost:4777 no navegador.
4. Adicione o Paprika a você mesmo como servidor MCP por HTTP em
   http://localhost:4777/mcp. No Claude Code:
   claude mcp add --transport http paprika http://localhost:4777/mcp
   Se precisar reiniciar ou abrir uma sessão nova para ver as ferramentas,
   me avise.
5. Quando as ferramentas aparecerem, chame `get_design_guide` com
   `language: "pt-BR"` e desenhe um pequeno frame de boas-vindas no canvas
   para eu ver funcionando.

Se algo falhar, me mostre o erro e o que você sugere. Mantenha a porta 4777 no
host: o servidor só aceita essa porta.
```

## O que dá para fazer

- Organizar os designs em **workspaces**, cada um com as próprias páginas e uma capa na tela inicial.
- Desenhar frames, formas, texto, imagens e **vetores livres** com a caneta.
- Criar **componentes** e reutilizá-los como instâncias; trocar entre **tema claro e escuro** com tokens de design.
- Fazer **diagramas**: caixas, decisões, notas adesivas e setas que acompanham as formas.
- Colar SVG ou HTML de qualquer lugar e receber camadas editáveis; baixar o resultado em SVG.
- Compartilhar componentes por **bibliotecas** com versões publicadas, e dar a um workspace um **design system** que o `lint_design` confere.
- Desenhar e animar **pixel art**: sprites com camadas, frames e paleta, e importação do Aseprite.
- Ver **cada agente conectado** no canvas, com cursor, nome e cor próprios.
- Trabalhar **em time sem servidor**: `paprika serve --team` conecta o Paprika e os agentes de cada pessoa peer to peer (Iroh + CRDT Loro), com convite por link ou QR e só as chaves do time aceitas ([Sincronização de time](sincronizacao-time.md)).

A lista completa de ferramentas e atalhos está em [Usando o canvas](canvas.md).

## Para saber mais

| Se você quer… | Leia |
|---|---|
| Instalar passo a passo, ou conectar outro agente | [Instalar com Docker](instalar.md) · [Conectar o seu agente](conectar-agente.md) |
| Aprender o canvas, os atalhos e os diagramas | [Usando o canvas](canvas.md) |
| Conectar um agente, ver todas as ferramentas MCP e o formato do arquivo | [Agentes e MCP](mcp.md) |
| Rodar com Docker: importar, exportar, backup, portas | [Docker](docker.md) |
| Compilar a partir do código, rodar os testes, contribuir com código | [Desenvolvimento](desenvolvimento.md) · [CI](ci.md) · [Desempenho](desempenho.md) |
| Entender como ele é construído | [Arquitetura](arquitetura.md) · [Servidor Go](../../server/README.pt-BR.md) · [Decisões (ADRs)](adr/) |
| Conferir uma tela contra o board aprovado | [Verificação visual](verificacao-visual.md) |
| Ver o que o MCP de outro agente ensinou sobre o nosso | [Estudo de MCP: Paper 0.5.19](research/paper-mcp-0.5.19.md) |
| Ver o que está planejado | [Roadmap](ROADMAP.md) · [Backlog](backlog.md) |

## Bom saber

- O Paprika só escuta na sua própria máquina (`localhost`) e **não tem login por padrão**. Um login do dono com banco criptografado existe como opção experimental ([primeira configuração com login](docker.md#primeira-configuração-com-login)). Em qualquer caso, não o exponha numa rede em que você não confia.
- Screenshots e exportação de imagem são desenhados pelo renderizador do próprio Paprika, que a imagem Docker já traz; não precisa de navegador.
- Achou um problema de segurança? Reporte de forma privada, como explica o [docs/pt-BR/SECURITY.md](SECURITY.md), e não numa issue pública.
- O que funciona com teclado, leitor de tela e movimento reduzido, o que ainda falta e como reportar um problema de acessibilidade: [docs/pt-BR/ACCESSIBILITY.md](ACCESSIBILITY.md).

## Como contribuir

Ideias, relatos de bug e pull requests são bem-vindos. Comece pelo [docs/pt-BR/CONTRIBUTING.md](CONTRIBUTING.md); todo mundo que participa segue o [Código de Conduta](CODE_OF_CONDUCT.md).

O Paprika é um projeto original. O Paper (paper.design) foi apenas referência de conceito ("canvas em HTML/CSS conectado a agentes"); nenhum código, asset ou comportamento foi copiado ou obtido por engenharia reversa.

## Apoie o Paprika

O Paprika é gratuito e vai continuar sendo. Se ele te ajuda, você pode apoiar o desenvolvimento pelo [GitHub Sponsors](https://github.com/sponsors/leonardo-moraes360) ou pelo botão **Sponsor** no topo deste repositório.

## Licença

[MIT](../../LICENSE)
