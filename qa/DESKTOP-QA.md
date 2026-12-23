# QA do app desktop e segurança da CLI — runbook

Fase 3 do `qa/PLANO-DE-TESTES.md` (G10, RF-12, G6). Este runbook cobre:
instrumentação do app desktop (Tauri), matriz de renderizadores e os
cenários de segurança de acesso/CLI que ainda não são automatizáveis.

Data da última verificação: 2026-12-21 (repo em `qa/wave3-desktop-g10`, paprika 2.2.0).

## 1. Arquitetura do desktop (verificada no código)

`apps/desktop/src-tauri` — Tauri **2.13.0**, CSP estrita
(`default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; img-src 'self' data:; font-src 'self' data:`),
`frontendDist: ../splash` (splash screen enquanto o servidor sobe).

Sidecars bundled (`externalBin`): `paprika` (servidor Go), `paprika-render`
(roteirizador de render nativo) e `paprika-sync` (sync ao vivo).

O `main.rs` sobe o servidor assim (src/main.rs:306-331):

```
paprika serve --exit-on-stdin-close --token-stdin --login --desktop-stdin
  --db <data_dir>/paprika.db --port <4777 ou 0> --host 127.0.0.1
```

- Porta: `PREFERRED_PORT = 4777`; se estiver em uso, cai para `0` (efeômera).
- Env dos sidecars: `PAPRIKA_INSTALL=desktop`, `PAPRIKA_RENDER` (binário do
  renderizador nativo), `PAPRIKA_SYNC`, `PAPRIKA_IMPORT_DIRS`.
- stdin/stdout/stderr do servidor são **pipados** pelo processo desktop.
- Métricas de timing (opt-in): `PAPRIKA_DESKTOP_TIMINGS=1` → no stderr do
  desktop: `[paprika-desktop] timing shutdown_ms=… server_ready_ms=…
  window_navigate_ms=…`.
- `native_gpu::DesktopGpuState.shutdown()` é chamado no stop (main.rs:456).

## 2. Build e execução

| Alvo | Comando |
| --- | --- |
| Pacotes desktop (deb/AppImage) | `pnpm desktop:package` (build + `prepare.mjs` + `tauri build --bundles deb,appimage --locked`) |
| Build de desenvolvimento | `pnpm build && cd apps/desktop/src-tauri && pnpm dlx @tauri-apps/cli@2.13.0 dev` |
| Perf do desktop | `pnpm desktop:perf` (`apps/desktop/scripts/perf.mjs`) |
| Manifesto do updater | `node apps/desktop/scripts/make-updater-manifest.mjs` (tem teste próprio: `make-updater-manifest.test.mjs`) |

`prepare.mjs` detecta o triple do host (ou `TAURI_TARGET_TRIPLE`), respeita
`CARGO_TARGET_DIR` compartilhado e monta os sidecars Go/Rust do alvo.

### Devtools em builds de debug (G10)

Comportamento padrão do Tauri v2: **builds debug têm inspetor do webview
habilitado** (Linux: WebKitGTK Inspector; macOS: menu Develop do Safari;
Windows: WebView2 DevTools). Builds release **não** têm — exigiriam a feature
`tauri/devtools`, que este repo **não** habilita no `Cargo.toml` do src-tauri.

> ⚠️ PENDENTE DE VERIFICAÇÃO EM EXECUÇÃO REAL: abrir o app em `tauri dev`
> neste host (GUI) e confirmar em cada SO como o inspetor é acionado (menu de
> contexto, atalho ou `WEBKIT_INSPECTOR_SERVER`). Anotar o resultado aqui.

### Captura de logs dos sidecars

1. Rodar o binário do desktop **a partir de um terminal** — stdout/stderr dos
   sidecars saem no terminal do processo pai (eles são pipados, não descartados).
2. `PAPRIKA_DESKTOP_TIMINGS=1` para as métricas de lifecycle.
3. Logs do servidor Go: `paprika serve` escreve em stderr (ex.: a linha
   `canvas: http://…` que o harness de e2e parseia).

## 3. Matriz de renderizadores (RF-12)

| Renderizador | Onde | Como é construído/ativado |
| --- | --- | --- |
| WASM (`paprika_render`) | browser | `crates/render/build.mjs` → `wasm-bindgen --target web` → `apps/web/src/wasm/` (gitignored). `PAPRIKA_REQUIRE_WASM=1` faz o build falhar se faltar toolchain; sem isso, o canvas cai no renderer DOM. |
| Sidecar nativo `paprika-render` | desktop | compilado com feature `native-gpu` (`server` feature no build do sidecar); o desktop aponta `PAPRIKA_RENDER` para o binário. |
| GPU no browser | WIP | `apps/web/src/components/frontends/canvas/wasm/native-gpu.ts` (trabalho em andamento de outro agente — monitorar; ainda fora de `main`). |

Variéis úteis: `PAPRIKA_SKIP_RENDER_SIDECAR=1` (pula o build do sidecar),
`CARGO_TARGET_DIR` (cache compartilhado entre worktrees — mas `build.mjs`
espera o target **local** do crate: usar symlink, não a env var).

## 3.5. Suíte automatizada Rust do shell desktop (`apps/desktop/src-tauri`, G10 / R-147 / R-148)

O shell Tauri possui suíte unitária Rust executada na CI pelo job **`Desktop shell (cargo fmt, clippy, test)`** em `.github/workflows/ci.yml` (acionado automaticamente em PRs que tocam `apps/desktop/src-tauri/`, rodando `cargo fmt --check`, `cargo-audit`, `cargo clippy --locked --all-targets -- -D warnings` e `cargo test --locked`).

### Cobertura automatizada por módulo

- `src/main.rs`: validação estrita de URL do servidor loopback (`127.0.0.1:<porta>`), guardas de navegação (`is_allowed_navigation` — permite splash `tauri://`/`asset://`/`http://tauri.localhost`, origem do servidor, `about:blank` e `about:srcdoc` [R-147]; bloqueia origens externas, spoofs de subdomínio/userinfo, portas erradas, `javascript:`, `file://`, `data:`, `blob:`), filtro do navegador externo (`is_external_browser_url`), confinamento de origem em `PAPRIKA_DESKTOP_PATH` (`start_url`), parâmetros de janela (`with_window`), resolução de sidecars irmãos (`paprika`, `paprika-render`, `paprika-sync`), encerramento gracioso por fechamento de `stdin` (`stop_server`), detecção de porta ocupada (`port_free`), permissões `0700`/`0600` e escrita atômica (`ensure_private_dir`, `write_private`, `write_private_overwrite`), geração de segredos (`new_token`), guardião de concorrência do updater (`UpdaterBusyGuard`), flags `LIBGL_ALWAYS_SOFTWARE` e `PAPRIKA_DESKTOP_TIMINGS`, escape JSON (`serde_json_string`), scripts de inicialização (`__PAPRIKA_DESKTOP_CHROME__`, `__PAPRIKA_DESKTOP_NATIVE_GPU__`, `__PAPRIKA_DESKTOP_UPDATER__`) e invariantes de segurança em `tauri.conf.json`, `capabilities/default.json`, `permissions/desktop-commands.toml` e `Cargo.toml`.
- `src/native_gpu.rs`: padrão Vulkan nativo no Linux (`enabled()`), ciclo de vida idempotente (`DesktopGpuState`, `shutdown`, `reset`, `timings`), contrato JSON camelCase (`DesktopGpuInfo`, `DesktopGpuTimings`), detecção/fallback gracioso sem GPU Vulkan (`info`, R-147 / ADR 0026) e validação de pacotes binários IPC (`decode_{scene,image,font,render_view}_packet`).
- `src/updater.rs`: comparação monotônica SemVer (incluindo prefixo `v`, build metadata, pré-releases e entradas inválidas), bucketing determinístico de staged rollout (`install-id`), resolução/validação de endpoints por canal, capacidades por bundle/pubkey e máquina de estados de `pending-update.json` → rollback automático do SQLite com limpeza de `-wal`/`-shm` e permissão `0600` (R-140).
- `src/keychain.rs`: protocolo IPC do keychain do SO (`probe`, `remember`, `forget` e tratamento de erros).

### Como rodar localmente

`tauri::generate_context!()` exige a existência dos caminhos de `externalBin` e `apps/web/dist/client` em tempo de compilação (na CI são criados placeholders temporários; **nunca commite `binaries/` nem `target/`**). No Linux, são necessários os headers de desenvolvimento do WebKitGTK/GTK/DBus (`libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev libdbus-1-dev`):

```sh
# Com headers WebKitGTK/GTK/DBus instalados no host:
triple=$(rustc --print host-tuple)
mkdir -p apps/desktop/src-tauri/binaries apps/web/dist/client
touch "apps/desktop/src-tauri/binaries/paprika-$triple" \
      "apps/desktop/src-tauri/binaries/paprika-render-$triple" \
      "apps/desktop/src-tauri/binaries/paprika-sync-$triple"
cd apps/desktop/src-tauri
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
```

Em hosts Linux sem os pacotes `-dev` do WebKitGTK/DBus instalados, a mesma suíte pode ser executada isoladamente em container (`rust:1.93-bookworm`) montando o repositório como `:ro`, instalando os pacotes listados acima e copiando `apps/desktop` e `crates/render` para um diretório temporário dentro do container.

## 4. Segurança de acesso (procedimento manual — G6)

Cenários especificados em `qa/features/seguranca-acesso.feature` (tag `@todo`
— sem steps automatizados). Cobertura automatizada atual são testes Go de
peça: `server/cmd/paprika/{login,cli_auth,setuplink,mcpauth,access,encrypted}_test.go`,
`keystore/`, `internal/totp/`.

Procedimento manual mínimo (instância com login):

1. **Setup-link**: `paprika setup-link --db <db>` com o servidor parado →
   imprime link de uso único (validade 10 min; janela loopback de 30 min no
   Docker). Abrir no navegador e concluir a configuração da senha (Argon2id
   t=3, 64 MiB, p=4).
2. **Login**: senha errada 5× → `423 Locked` + backoff; cookie de sessão
   24h/7d; bind 127.0.0.1 + validação de Host/Origin.
3. **TOTP**: 6 dígitos, janela 30 s; verificar aceitação dentro e fora da janela.
4. **key-file**: `paprika key-file --db <db> --out <arquivo>` — pede senha ou
   código de recuperação (interativo); grava 0600 e **nunca sobrescreve**.
   Com o arquivo: `paprika serve --login --key-file …` sobe destravado (o
   navegador continua pedindo a senha).
5. **Backup/restore**: automatizado por `qa/features/seguranca-cli.feature`
   (`@cli @smoke`, 4 cenários verdes em 2026-12-19): artefato `.paprika-backup`
   cifrado (age), chave `<db>.backup-key` 0600, restore em banco novo, recusa
   de banco existente, falha com chave inválida. Rode com `pnpm test:bdd`.
   Tokens de agente (`ppk_…`, escopos viewer/commenter/editor): ver
   `mcpauth_test.go` / `access_test.go`.

## 5. Checklist manual do desktop (RF-12)

- [ ] Splash → login → canvas abre sem erro de console (`pageerror` limpo).
- [ ] Fechar a janela derruba os sidecars (`shutdown_ms` presente com timings).
- [ ] Porta 4777 ocupada → app sobe em porta efêmera sem quebrar o canvas.
- [ ] `PAPRIKA_IMPORT_DIRS` importa documentos corretamente.
- [ ] Inspetor disponível em build de debug (item 2 — verificar por SO).
- [ ] Updater: `make-updater-manifest` gera manifesto válido — **OTA em si não
  tem teste automatizado (gap P0 do plano)**; testar manualmente quando houver
  release de teste.

## 6. Gaps conhecidos (fase 3)

1. **Updater OTA em execução real com build assinada (P0 parcial)** — a lógica Rust (`updater.rs`), o gerador de manifesto (`make-updater-manifest.test.mjs`) e o contrato de CI já são testados automaticamente, mas o download/instalação OTA ponta a ponta com chave pública minisign real continua manual (`@todo` em `atualizador-ota.feature`).
2. **Sem E2E automatizado na janela WebView Tauri** — a lógica de segurança, navegação (`about:srcdoc`), CSP/capabilities, renderizador Vulkan/fallback, keychain, updater e ciclo de vida de sidecars do shell Rust agora é coberta por `cargo test` em `apps/desktop/src-tauri/` (e no job `Desktop shell` da CI); apenas interações visuais nativas do WebView (menu macOS, DevTools em debug, GPU Vulkan real) seguem no checklist manual acima.
3. **Federation/Explore (G7)** — opt-in/experimental; cenários CLI/HTTP automatizados conforme disponíveis; federado multi-instância real segue fora do escopo do desktop.
4. `seguranca-acesso.feature` é só spec (`@todo`) — automatizar exige orquestrar
   setup-link + navegador + TOTP (possível via steps MCP/HTTP como os de
   `overview.ts`; próximo passo natural da camada BDD).