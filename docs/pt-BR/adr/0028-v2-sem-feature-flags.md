[🇺🇸 English](../../en-US/adr/0028-v2-zero-feature-flags.md) | 🇧🇷 Português

# ADR 0028: Paprika v2.0 — Sem feature flags e configuração 100% via interface

- Status: Aceito (2026-12-18)
- Data: 2026-12-18
- Baseado em: [ADR 0002](0002-renderizador-canvas-rust-wasm.md), [ADR 0004](0004-sincronizacao-p2p-time.md), [ADR 0015](0015-acesso-criptografia-backups.md), [ADR 0017](0017-app-desktop-tauri.md), [ADR 0020](0020-comunidade-e-federacao.md), [ADR 0021](0021-conta-chaves-backups.md), [ADR 0026](0026-canvas-gpu-nativo-desktop-linux.md)
- Pranchas de design: `docs/en-US/assets/boards/v2-zero-flags/` (workspace fonte: `"Paprika v2.0 · Zero Feature Flags"`)

## Contexto

Ao longo do ciclo 1.x, grandes capacidades entraram de forma incremental atrás de variáveis de ambiente, flags de CLI, parâmetros de URL e aliases de compatibilidade para não quebrar instalações existentes:

- **Login e criptografia em repouso** ficaram atrás de `--login` / `PAPRIKA_LOGIN=1` no CLI e no Docker (marcados como "Experimental"), enquanto já vinham ligados por padrão no app desktop, convivendo com um modelo paralelo de token estático (`PAPRIKA_TOKEN`, `PAPRIKA_MCP_TOKEN`, `?token=`).
- **Modo time** expôs `--team`, `--team-name`, `--team-no-relay`, `--team-bind` e `compose.team.yaml`, mesmo o `paprika serve` já iniciando o `paprika-sync` sob demanda sempre que o binário está disponível.
- **Explorar (P2P) e Federação (ActivityPub)** misturavam consentimento explícito no app com travas por variável de ambiente (`PAPRIKA_EXPLORE=off`, `PAPRIKA_FEDERATION=off`), configuração de rede só no boot (`--federation-listen`, `PAPRIKA_FEDERATION_LISTEN`, `PAPRIKA_FEDERATION_URL`, `PAPRIKA_EXPLORE_BOOTSTRAP`) e knobs de laboratório/teste (`PAPRIKA_FEDERATION_ALLOW_PRIVATE`, `PAPRIKA_EXPLORE_NO_RELAY`, `PAPRIKA_EXPLORE_BIND`).
- **Checagem de atualizações e Google Fonts** expunham overrides por variável no servidor (`PAPRIKA_UPDATE_CHECK`, `PAPRIKA_WEB_FONTS`) em vez de ficarem estritamente em Configurações.
- **Renderizador do canvas e transições de abertura** carregavam quatro opções manuais de renderizador mais o alias legado `?renderer=wasm`, overrides de env da GPU nativa no desktop e `?transition=auto|view|simple` persistido em `localStorage`.
- **Aliases legados da 1.x** acumularam no CLI e no MCP (`PAPRIKA_MCP_TOKEN`, `PAPRIKA_BACKUP_DIR`, `PAPRIKA_PORT`, alias `label` no topo do MCP para `historyLabel`).

Manter dois ou mais modos de execução por subsistema multiplica combinações de teste, complica a documentação e faz uma ferramenta local-first parecer um servidor configurado por dezenas de variáveis de ambiente.

## Decisão

Na **Paprika v2.0**, eliminar todas as feature flags de produto e aliases legados da 1.x, levar toda configuração de recursos do usuário para a interface persistida no SQLite e manter variáveis de ambiente apenas para infraestrutura (caminhos em disco, arquivo de chave para subida headless, token de agente para stdio, backups e contrato interno de empacotamento):

### 1. Remoção de aliases legados da 1.x e workarounds de debug (PR 1)
- Remover `PAPRIKA_MCP_TOKEN`, `PAPRIKA_BACKUP_DIR`, `PAPRIKA_PORT`, `?renderer=wasm` e o alias deprecado `label` no topo das tools MCP (passando a recusar `"label"` com a sugestão `"did you mean historyLabel?"`).
- Remover `?transition=auto|view|simple` e `localStorage["paprika.open-transition"]`; o shell desktop Linux passa `softwareRendering` internamente em `__PAPRIKA_DESKTOP_CHROME__`.
- Restringir overrides de runtime do desktop (`PAPRIKA_DESKTOP_PATH`, `PAPRIKA_UPDATER_ENDPOINT`) a `#[cfg(debug_assertions)]` (`PAPRIKA_DESKTOP_TIMINGS` permanece para os benchmarks release do `pnpm desktop:perf`).

### 2. Comunidade (Explorar e Federação), Time, Fontes e Atualizações 100% na UI (PR 2)
- **Modo time:** sempre ativo automaticamente quando `paprika-sync` estiver presente (sobe imediato se `<db>.team/team.json` existir; sob demanda pela UI caso contrário). O nome do membro vem do perfil do dono. Remover `--team`, `--team-name`, `--team-no-relay`, `--team-bind`, `PAPRIKA_TEAM_NAME` e `compose.team.yaml`.
- **Explorar e Federação (zero envs, recarga a quente):**
  - Salvar `federation_public_url`, `federation_listen_addr` (padrão `127.0.0.1:4778`, ou `0.0.0.0:4778` no Docker) e `explore_bootstrap` na tabela `meta` já existente no SQLite (sem nova migração de schema).
  - Subir/derrubar a quente o listener ActivityPub (`ap.Listener`) e reiniciar a quente o sidecar do Explorar quando **Configurações › Comunidade** mudar, sem reiniciar o servidor.
  - Manter o consentimento explícito na UI (ADR 0020) e a restrição a loopback fora do Docker para manter TLS no proxy reverso.
  - Remover `--federation-listen`, `PAPRIKA_FEDERATION*`, `PAPRIKA_EXPLORE*` e o estado `locked` na UI. Overrides de teste/lab (`AllowPrivate`, `NoRelay`, `Bind`) ficam apenas nas structs/helpers de teste Go.
- **Checagem de atualizações e Google Fonts (zero envs):**
  - Remover `PAPRIKA_UPDATE_CHECK` e o aviso de trava por env na UI; a checagem segue opt-in em Configurações (`meta.update_check`).
  - Remover `PAPRIKA_WEB_FONTS`; ler `meta.web_fonts` (`on` por padrão, `off` para fontes apenas locais) dinamicamente e expor um interruptor em **Configurações › Fontes**.

### 3. Renderizador automático do canvas como padrão (PR 3)
- Tornar automática a seleção padrão do canvas: Vulkan nativo no Desktop Linux (ADR 0026) → WebGPU no navegador → WASM `vello_cpu` → DOM, com fallback transparente em caso de falha de adaptador/dispositivo.
- Simplificar o seletor da `ZoomBar` para **Automático** (indicando o backend ativo) vs. **Modo compatibilidade (DOM)**; manter `?renderer=dom|cpu|gpu` apenas para captura automatizada/E2E/diagnóstico.
- Remover `PAPRIKA_DESKTOP_GPU_ALLOW_SOFTWARE` e `PAPRIKA_DESKTOP_GPU_TIMINGS` do comportamento release e avaliar a deduplicação do renderizador Vulkan Linux com `paprika-render` antes da release.

### 4. Login + criptografia em repouso como modo único (PR 4)
- Remover `--login`, `PAPRIKA_LOGIN`, `PAPRIKA_TOKEN`, `?token=`, `--insecure-no-auth` e `--token-stdin` (o segredo de perímetro da janela desktop entra no payload interno de `--desktop-stdin`).
- Remover todos os rótulos "(experimental)" dos logs, ajuda do CLI e interface.
- Servidores headless e Docker destravam sem interação via `--key-file` / `PAPRIKA_KEY_FILE` (apenas em instância já configurada); agentes autenticam exclusivamente com tokens `ppk_…` com escopo (`Authorization: Bearer` em HTTP ou `PAPRIKA_AGENT_TOKEN` via proxy stdio `paprika mcp`).
- **Migração de banco 1.x → 2.0:** ao abrir um `paprika.db` 1.x em texto plano sem `<db>.keys`, o `paprika serve` cria automaticamente um backup pré-criptografia (`<db>.v1-pre-encrypt.bak`, modo `0600`), sobe em `needs-setup` e cifra o banco ao vivo (`encryptLive`) assim que o dono conclui a configuração inicial.
- **Suítes de teste sem backdoors:** `packages/e2e/test/harness.ts` gera e faz cache de um diretório template cifrado (Argon2id uma única vez por rodada, com banco + `.keys` + `--key-file` + token editor `ppk_…`) e clona esse template para cada instância de teste, exercitando o fluxo real de produção da v2.0.

### 5. Rondas de qualidade pré-release v2.0 (PRs 5–8)
Após o corte estrutural (PRs 1–4), quatro rondas dedicadas rodam antes da tag `v2.0.0`:
1. **Core declarativo e adaptadores (PR 5):** isolar lógica pura/domínio de SQLite, criptografia, GPU/Vulkan/WebGPU, rede/Iroh/ActivityPub e chaveiro do SO/Tauri atrás de adaptadores estreitos.
2. **Simplificação de código (PR 6):** eliminar ramificações mortas, indireções sem ganho e soluções "inteligentes"/ofuscadas preservando todas as invariantes e testes de arquitetura.
3. **Performance Web e Desktop (PR 7):** otimização guiada por profiling de velocidade, alocações e memória na Web (`displayList`, memória linear WASM, commits React, `slowTabVersionLag`, `spriteScrubFrameMs`) e no Desktop/Servidor (cold start, RSS da árvore, `pprof` CPU/alocações em Go sob SQLite cifrado, buffers de staging em Rust).
4. **Limpeza de comentários (PR 8):** remover comentários óbvios, redundantes, históricos ou defasados, mantendo apenas comentários que explicam o *como* de mecânicas realmente complexas e diretivas obrigatórias de ferramenta.

## Superfície final de variáveis de ambiente na v2.0

| Categoria | Variáveis mantidas | Finalidade |
| --- | --- | --- |
| Operação | `PAPRIKA_DB`, `PAPRIKA_KEY_FILE`, `PAPRIKA_AGENT_TOKEN` | Caminho do banco, destravamento headless, token `ppk_…` para MCP stdio |
| Caminhos em disco | `PAPRIKA_IMPORT_DIRS`, `PAPRIKA_SCREENSHOTS`, `PAPRIKA_FONT_DIRS` | Pastas permitidas de importação, screenshots e fontes locais |
| Backups | `PAPRIKA_BACKUP_TO`, `PAPRIKA_BACKUP_S3_*` (`AWS_*`) | Destino local/S3 e credenciais |
| Empacotamento interno | `PAPRIKA_INSTALL`, `PAPRIKA_BIND_INTERNAL`, `PAPRIKA_WEB_ROOT`, `PAPRIKA_RENDER`, `PAPRIKA_SYNC`, `PAPRIKA_HEALTH_PORT`, `GOMEMLIMIT` | Contrato interno do Dockerfile / sidecars Tauri |

## Consequências

- **Release major com quebras (`2.0.0`):** a remoção de `PAPRIKA_TOKEN`, `PAPRIKA_MCP_TOKEN`, `PAPRIKA_BACKUP_DIR`, `--login`, `--team`, `--federation-listen`, `PAPRIKA_EXPLORE*`, `PAPRIKA_FEDERATION*`, `PAPRIKA_UPDATE_CHECK`, `PAPRIKA_WEB_FONTS` e do alias MCP `label` exige guia de atualização (`atualizando-v2.md`) e bump semver para `2.0.0`.
- **Modelo mental mais simples:** todo recurso fica ligado ou configurado diretamente em Configurações, salvo no banco SQLite cifrado e incluído nos backups automáticos.
- **Sem travas administrativas por variável de ambiente:** operadores que precisem de isolamento total de rede usam isolamento de rede (loopback padrão, rede do container) e os controles na interface em vez de variáveis kill-switch.
- **SQLite cifrado universal:** os orçamentos de performance em `packages/e2e/test/perf` precisam ser revalidados sob o VFS cifrado no PR 4 e ajustados na Ronda 7 caso necessário.
