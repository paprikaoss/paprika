[🇺🇸 English](../en-US/install.md) | 🇧🇷 Português

# Instalar o Paprika

O Paprika roda no seu próprio computador. Escolha o app desktop para uma instalação direta, ou rode a imagem Docker publicada em um único comando.

## App desktop

Os downloads diretos para Linux, macOS e Windows estão na [página de Downloads](https://paprikaspice.org/pt-BR/downloads/) e em cada [release no GitHub](https://github.com/paprikaoss/paprika/releases/latest):

- **Linux**: `.deb` (Debian/Ubuntu) e AppImage (amd64)
- **macOS**: `.dmg` para Apple Silicon (`aarch64`) e `.dmg` para Intel (`x64`)
- **Windows**: instalador NSIS 64 bits (`-setup.exe`, x64)

O app desktop empacota o servidor Go junto com o **`paprika-render`** (screenshots no servidor e exportação em PNG/JPEG/WebP/AVIF/PDF) e o **`paprika-sync`** (modo time P2P e Explorar), então tudo funciona direto sem Docker nem navegador separado.

Ele roda com login local e criptografia em repouso ligados, opção **Lembrar neste computador** (keychain do SO), barra de menu nativa (*Verificar atualizações…*, *Conectar agente (MCP)…*, *Abrir pasta de dados*), canais de atualização Stable/Beta, backups versionados automáticos antes de atualizar e rollback automático na inicialização. Os dados ficam na pasta de dados do app (`~/.local/share/org.paprikaspice.desktop/` no Linux) e a URL do MCP é gravada em `mcp-url.txt` (porta 4777 quando livre).

### Notas da primeira abertura

- Os builds de macOS e Windows ainda não têm assinatura de certificado pago de plataforma. No macOS, abra pela primeira vez clicando com o botão direito › **Abrir**, ou em **Ajustes do Sistema** › **Privacidade e Segurança** › **Abrir Mesmo Assim**. No Windows, clique em **Mais informações** › **Executar assim mesmo** no aviso do SmartScreen.
- Cada release inclui checksums SHA-256 assinados, SBOM em SPDX e proveniência de build SLSA.

Detalhes: [App desktop](../../apps/desktop/README.pt-BR.md) · [Política de assinatura de código](politica-assinatura-codigo.md).

## Rodar com Docker

Uma única imagem multi-arquitetura (`linux/amd64` e `linux/arm64`) inclui o servidor, o canvas, o `paprika-render` e o `paprika-sync`, assinada e com SBOM.

### Sem montar (recomendado)

```bash
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:latest
```

Também publicada no Docker Hub (`paprikaoss/paprika:latest`, sem limite de taxa para pulls anônimos pelo Docker-Sponsored Open Source Program). Abra http://localhost:4777 no navegador e dê dois cliques em um workspace para abrir o canvas.

Veja [imagens publicadas](docker.md#imagens-publicadas) para tags e verificação de assinatura.

### Com Docker Compose (build local)

Se quiser clonar o repositório e compilar localmente (precisa do [Docker](https://docs.docker.com/get-docker/) com Compose e Git):

```bash
git clone https://github.com/paprikaoss/paprika.git
cd paprika
docker compose up -d --build
```

```bash
docker compose down   # parar
docker compose up -d  # subir de novo
```

Os seus designs ficam em um volume do Docker, então sobrevivem a reinícios e atualizações.

## Atualizar

Atualizar não mexe nos seus designs: eles continuam na pasta de dados do app, no volume `paprika-data` ou no arquivo SQLite. Na primeira inicialização, uma versão mais nova copia o banco para `<banco>.v<de>-to-v<para>.<hora UTC>.bak` e depois faz a migração.

### App desktop

Abra **Verificar atualizações…** no menu nativo do sistema ou clique no rótulo da versão no rodapé do menu lateral. Você pode alternar entre os canais **Stable** e **Beta**, consultar os **Backups versionados de atualização** em **Configurações › Backups** e contar com rollback automático na inicialização caso uma atualização falhe.

### Com a imagem Docker publicada

Troque o container mantendo o volume:

```bash
VERSION=1.5.1   # a versão para a qual você vai
docker pull ghcr.io/paprikaoss/paprika:$VERSION
docker rm -f paprika
docker run -d --name paprika -p 127.0.0.1:4777:4777 -v paprika-data:/data ghcr.io/paprikaoss/paprika:$VERSION
```

### Com Docker Compose

```bash
cd paprika
git pull
docker compose up -d --build
```

### Pelo código-fonte

Rode `git pull`, `pnpm install --frozen-lockfile` e `pnpm build`, e depois suba `server/bin/paprika serve` de novo. Veja [rodar sem Docker](desenvolvimento.md#rodar-sem-docker) para as instruções completas.

### Ser avisado quando houver versão nova

A verificação de atualizações vem desligada por padrão, então nada sai da sua máquina até você ativá-la.

Para ligar, clique na versão no rodapé do menu lateral (por exemplo **Paprika 1.5.1**) e marque **Avisar quando houver versão nova**.

Com o aviso ligado:

- O servidor consulta a API pública de releases do GitHub uma vez por dia. A consulta é anônima, sem ID e sem nenhum dado dos seus workspaces.
- Quando sai uma versão nova, o item **Nova versão** aparece no menu lateral. Ele abre os passos de atualização acima, com um prompt pronto para colar no seu agente ou os comandos para rodar você mesmo.
- **Pular esta versão** esconde o aviso até o próximo lançamento.
- O Paprika nunca baixa nem instala atualizações sozinho.

Para definir esse comportamento para todos os navegadores, configure `PAPRIKA_UPDATE_CHECK=on` ou `off` no servidor. Isso trava a caixa de seleção no app. Builds de desenvolvimento (`dev`) não têm versão para comparar, então nunca verificam.

## Bom saber

- Mantenha a porta 4777 ao rodar com Docker ou pelo código-fonte. O servidor verifica cabeçalhos Host/Origin para impedir que outros sites falem com ele.
- No Docker e pelo código-fonte, o Paprika escuta apenas na sua máquina (`127.0.0.1`) e sobe sem login por padrão. Para ativar login do dono, criptografia em repouso, 2FA, backups criptografados e tokens por agente com escopo, suba com `PAPRIKA_LOGIN=1` e siga a [primeira configuração com login](docker.md#primeira-configuração-com-login). Em qualquer caso, não exponha o servidor em uma rede em que você não confia.
- Tanto o app desktop quanto a imagem Docker já incluem o sidecar `paprika-render` para screenshots e exportação de imagens/PDF, sem precisar de navegador.

## Próximos passos

- [Conecte o seu agente](conectar-agente.md) para ele desenhar e conversar no canvas.
- Veja [Docker](docker.md) para backups, importação e exportação, modo time e outras portas.
- Prefere não usar Docker nem o pacote desktop? [Rode a partir do código-fonte](desenvolvimento.md#rodar-sem-docker).
