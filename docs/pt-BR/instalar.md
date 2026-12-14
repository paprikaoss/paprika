[🇺🇸 English](../en-US/install.md) | 🇧🇷 Português

# Instalar com Docker

O Paprika roda no seu computador. O jeito mais rápido de começar é com Docker: uma única imagem inclui o servidor, o canvas e o renderizador, então você não precisa instalar mais nada.

## O que você precisa

- [Docker](https://docs.docker.com/get-docker/) com o Docker Compose (o Docker Desktop já inclui os dois).
- Git, caso queira clonar o repositório e fazer o build localmente.

## Suba o Paprika

```bash
git clone https://github.com/paprikaoss/paprika.git
cd paprika
docker compose up -d --build
```

O primeiro build leva alguns minutos. Quando terminar, abra http://localhost:4777 no navegador. Você vai ver os seus workspaces; dê dois cliques em um deles para abrir o canvas.

### Sem montar

Cada versão também sai como imagem pronta (assinada e com SBOM), então você pode pular o Git e o build local:

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:latest
```

Veja [imagens publicadas](docker.md#imagens-publicadas) para conferir o nome no Docker Hub e como verificar a assinatura.

## Parar e subir de novo

```bash
docker compose down   # parar
docker compose up -d  # subir de novo
```

Os seus designs ficam em um volume do Docker, então sobrevivem a reinícios e atualizações.

## Atualizar

Atualizar não mexe nos seus designs: eles continuam no volume `paprika-data` (ou no arquivo SQLite, quando você roda pelo código-fonte). Na primeira inicialização, uma versão mais nova copia o banco para `<banco>.v<de>-to-v<para>.<hora UTC>.bak` e depois faz a migração.

### Com Docker Compose

```bash
cd paprika
git pull
docker compose up -d --build
```

### Com a imagem publicada

Troque o container mantendo o volume:

```bash
VERSION=1.0.0   # a versão para a qual você vai
docker pull ghcr.io/paprikaoss/paprika:$VERSION
docker rm -f paprika
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:$VERSION
```

### Pelo código-fonte

Rode `git pull`, `pnpm install --frozen-lockfile` e `pnpm build`, e depois suba `server/bin/paprika serve` de novo. Veja [rodar sem Docker](desenvolvimento.md#rodar-sem-docker) para as instruções completas.

### Ser avisado quando houver versão nova

A verificação de atualizações vem desligada por padrão, então nada sai da sua máquina até você ativá-la.

Para ligar, clique na versão no rodapé do menu lateral (**Paprika 1.0.0**) e marque **Avisar quando houver versão nova**.

Com o aviso ligado:

- O servidor consulta a API pública de releases do GitHub uma vez por dia. A consulta é anônima, sem ID e sem nenhum dado dos seus workspaces.
- Quando sai uma versão nova, o item **Nova versão** aparece no menu lateral. Ele abre os passos de atualização acima, com um prompt pronto para colar no seu agente ou os comandos para rodar você mesmo.
- **Pular esta versão** esconde o aviso até o próximo lançamento.
- O Paprika nunca baixa nem instala atualizações sozinho.

Para definir esse comportamento para todos os navegadores, configure `PAPRIKA_UPDATE_CHECK=on` ou `off` no servidor. Isso trava a caixa de seleção no app. Builds de desenvolvimento (`dev`) não têm versão para comparar, então nunca verificam.

## App desktop (prévia)

Cada [release no GitHub](https://github.com/paprikaoss/paprika/releases/latest) também anexa builds do app desktop:

- Linux: `.deb` e AppImage
- macOS: `.dmg` para Apple Silicon e `.dmg` para Intel
- Windows: instalador (`-setup.exe`, x64)

O app roda o mesmo servidor em uma janela, com login ligado. Ele guarda os dados na pasta de dados do app (`~/.local/share/org.paprikaspice.desktop/` no Linux) e grava o endereço do MCP em `mcp-url.txt` nessa pasta (porta 4777 quando estiver livre).

### Limitações atuais

- As versões de macOS e Windows ainda não são assinadas. No macOS, abra pela primeira vez clicando com o botão direito › **Abrir**, ou em **Ajustes do Sistema** › **Privacidade e Segurança** › **Abrir Mesmo Assim**. No Windows, clique em **Mais informações** › **Executar assim mesmo** no aviso do SmartScreen.
- Ainda não há atualização automática.
- Screenshots e exportações raster ainda precisam da imagem Docker ou de um build pelo código-fonte.

Detalhes: [`apps/desktop`](../../apps/desktop/README.pt-BR.md) · [Política de assinatura de código](politica-assinatura-codigo.md).

## Bom saber

- Mantenha a porta 4777. O servidor só aceita essa porta para impedir que outros sites falem com ele.
- O Paprika escuta apenas na sua máquina e não tem login por padrão. Um login do dono com banco criptografado está disponível como opção experimental: suba com `PAPRIKA_LOGIN=1 docker compose up -d` e siga a [primeira configuração com login](docker.md#primeira-configuração-com-login). Em qualquer caso, não exponha o servidor em uma rede em que você não confia.
- A imagem Docker já inclui o renderizador do próprio Paprika para screenshots e exportação de imagens, então você não precisa de navegador.

## Próximos passos

- [Conecte o seu agente](conectar-agente.md) para ele desenhar no canvas.
- Veja [Docker](docker.md) para backups, importação e exportação, modo time e outras portas.
- Prefere não usar Docker? [Rode a partir do código-fonte](desenvolvimento.md#rodar-sem-docker).
