[🇺🇸 English](README.md) | 🇧🇷 Português

# Paprika desktop (prévia)

Um shell Tauri 2 que inicia o servidor Go `paprika` como sidecar e abre o app web numa janela. Nasceu do protótipo do [spike de desktop](../../docs/pt-BR/research/desktop-tauri.md); a decisão é o [ADR 0017](../../docs/pt-BR/adr/0017-app-desktop-tauri.md) (Aceito). Não faz parte do workspace pnpm nem do `pnpm build`; a CI só o monta num release.

## Build (Linux)

O empacotamento local é como o app é testado entre releases: `pnpm desktop:package` na raiz do repositório roda os passos abaixo. PRs que alteram `apps/desktop/src-tauri/` rodam o job rápido `Desktop shell` (`cargo fmt`, `cargo audit`, `clippy`, `cargo test`) em `ci.yml`, enquanto os pacotes completos dos 4 SOs são montados uma única vez na tag de release (`.github/workflows/release-desktop.yml`).

Precisa de Go, Rust e dos headers do WebKitGTK (`libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev`).

```sh
pnpm build
node apps/desktop/scripts/prepare.mjs
cd apps/desktop/src-tauri
pnpm dlx @tauri-apps/cli@2.13.0 build --bundles deb,appimage
```

No macOS e no Windows os mesmos passos valem com `--bundles app,dmg` ou `--bundles nsis` (e `--target <triple>` com `TAURI_TARGET_TRIPLE` para outra arquitetura); o release passa `mainBinaryName: "paprika-desktop"` para o binário do app nunca colidir com o sidecar `paprika` num disco que ignora maiúsculas. Esses builds ainda não são assinados (PAP-A-141).

`GO`, `RUSTC` e `CARGO` trocam as ferramentas que o `prepare.mjs` roda. O `prepare.mjs` compila os três sidecars (`paprika`, `paprika-render`, `paprika-sync`) em `src-tauri/binaries/`. Os pacotes saem em `src-tauri/target/release/bundle/`. `pnpm dlx @tauri-apps/cli@2.13.0 dev` roda sem empacotar.

## Em execução

- Dados: `paprika.db` na pasta de dados do app (`~/.local/share/org.paprikaspice.desktop/` no Linux).
- Porta 4777 quando livre, senão uma porta livre; a URL do MCP vai para `mcp-url.txt` na mesma pasta.
- `PAPRIKA_DESKTOP_PATH=/w/<id>` abre um workspace direto (apenas em builds de debug).

- O servidor roda com `--exit-on-stdin-close`: encerra de forma limpa quando o shell sai ou cai.
- Login (ADR 0021, D3): o servidor roda com `--login`. A primeira abertura mostra a primeira configuração na janela; as seguintes, a tela de destravar. Um banco antigo em texto claro passa pelo passo de cifrar no fim da configuração (PAP-A-187).
- Token de acesso (PAP-A-178): o shell guarda um token aleatório em `access-token` (modo 0600) na pasta de dados do app e entrega ao servidor na primeira linha do stdin (`--token-stdin`). Agentes podem mandar `Authorization: Bearer <conteúdo de access-token>` depois que o dono destrava; os tokens por agente de Configurações › Agentes são a melhor escolha.
- A janela (PAP-A-189): a segunda linha do stdin (`--desktop-stdin`) leva um segredo novo a cada abertura, o chaveiro que o SO oferece e a chave lembrada, se houver. A janela abre com `?desktop=<segredo>`, que o servidor troca por um cookie, então só a janela do app reserva a primeira configuração e usa **Lembrar neste computador**. Outros navegadores no mesmo computador continuam pedindo a senha.
- Lembrar neste computador (PAP-A-189): desligado por padrão. Ligado, a chave do cofre fica no chaveiro do SO (Chaveiro no macOS, Gerenciador de Credenciais no Windows, Secret Service no Linux) em `org.paprikaspice.desktop` / `vault-key`. O servidor pede ao shell para guardar ou apagar pela saída padrão (linhas `paprika-desktop/1 {…}`) e o shell responde pelo stdin; a chave nunca vai para o disco, os logs ou a página. Uma chave lembrada que não abre mais o chaveiro é apagada e a janela pede a senha. No Linux sem Secret Service a opção aparece desabilitada.
- No Linux sem nó de render DRM (ou com `LIBGL_ALWAYS_SOFTWARE=1`) o shell sinaliza `softwareRendering: true` em `__PAPRIKA_DESKTOP_CHROME__`, mantendo a transição de abertura sem View Transitions (F1 no spike).

- Sidecars embutidos (PAP-A-136): `paprika-render` (screenshots e exports raster/PDF, via socket Unix no Linux/macOS e TCP loopback autenticado no Windows) e `paprika-sync` (modo time e sync P2P do Explorar) vão junto ao `paprika` e são encontrados automaticamente, salvo override por `PAPRIKA_RENDER` ou `PAPRIKA_SYNC`.
- Telas desktop, barra de janela com a marca e atualização automática assinada com rollback (PAP-A-137, PAP-A-138, PAP-A-161): splash claro/escuro com marca oficial e recuperação de erro (`apps/desktop/splash/`), barra superior unificada de 36 px no Linux/Windows (sem moldura nativa, com controles amarelo/verde/vermelho do Paprika e alças de redimensionamento nas bordas) e no macOS (`TitleBarStyle::Overlay` com semáforo nativo + barra de menus do sistema) reunindo os menus *Arquivo*, *Editar*, *Exibir* e *Ajuda*, aviso de porta alternativa em **Conectar agente** quando `:4777` está ocupada, `install = "desktop"` com canais Estável/Beta, backups versionados de pré-atualização listados em **Configurações › Backups**, bridge de download/verificação/instalação/reinício via `tauri-plugin-updater` (`apps/desktop/src-tauri/src/updater.rs`, `apps/web/src/data/desktop-updater.ts`) com rollout gradual (`install-id`) e rollback automático na inicialização via `pending-update.json`.

### Atualizações OTA assinadas

Quando uma build de release tem chave pública do atualizador configurada (via `plugins.updater.pubkey` em `tauri.conf.json`, a variável de repositório `PAPRIKA_UPDATER_PUBKEY` no `release-desktop.yml`, ou override em tempo de execução via `PAPRIKA_UPDATER_PUBKEY`), o diálogo desktop cria o backup versionado do SQLite, baixa e verifica o pacote assinado (`AppImage`, `.deb` via `pkexec dpkg -i`, macOS `.app.tar.gz` ou Windows NSIS), grava `pending-update.json`, encerra o sidecar de forma limpa e reinicia na nova versão. Builds sem chave pública do atualizador operam em modo manual explícito (backup + link para o GitHub Releases).

Para ativar releases assinados na CI, gere um par de chaves minisign (`pnpm dlx @tauri-apps/cli@2.13.0 signer generate -w ~/.tauri/paprika.key`), salve a chave privada no secret `TAURI_SIGNING_PRIVATE_KEY` do GitHub (e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` se protegida por senha) e coloque a chave pública na variável de repositório `PAPRIKA_UPDATER_PUBKEY` ou em `apps/desktop/src-tauri/tauri.conf.json`. O `release-desktop.yml` passa então a assinar cada artefato do atualizador e anexar `latest.json` (`apps/desktop/scripts/make-updater-manifest.mjs`) ao GitHub Release; manifestos opcionais para rollout gradual também podem ser hospedados no site em `paprikaspice.org/desktop/{stable,beta}/latest.json`.

## Suítes WebKit e desempenho (PAP-A-140)

- `pnpm test:parity:webkit` — roda a paridade DOM × WASM CPU (`wasm.e2e.test.ts`) no Playwright WebKit (`packages/e2e/vitest.webkit.config.ts`).
- `pnpm test:e2e:webkit` — roda a suíte E2E do Playwright no WebKit.
- `pnpm test:perf:webkit` — roda os cenários de desempenho de pior caso do canvas no WebKit (orçamentos report-only até firmar o baseline WebKit).
- `pnpm desktop:perf` — roda `apps/desktop/scripts/perf.mjs` para medir início frio (`PAPRIKA_DESKTOP_TIMINGS=1`), RSS da árvore de processos em repouso, encerramento limpo (em repouso e com requisição em andamento, verificando checkpoint do WAL) e tamanho dos pacotes. Passe `-- --mode=sidecar` para medir diretamente o ciclo de vida do sidecar Go quando o binário Tauri não estiver compilado localmente.
