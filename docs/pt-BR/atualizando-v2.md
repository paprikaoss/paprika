[🇺🇸 English](../en-US/upgrading-v2.md) | [🇧🇷 Português](atualizando-v2.md)

# Atualizando do Paprika 1.x para o 2.0

O Paprika 2.0 remove as feature flags de produto e unifica todas as instalações (app desktop, CLI e Docker) em um único modo de execução: **login do dono + criptografia em repouso sempre ligados**, **configuração via interface** para Comunidade, Fontes Web e Verificação de Atualizações, e renderizador **Automático** no canvas. Veja o [ADR 0028](adr/0028-v2-sem-feature-flags.md) para o racional completo.

## O que mudou

### 1. Login e criptografia em repouso agora são o único modo

- `paprika serve` sempre sobe com autenticação do dono e criptografia SQLite Adiantum em repouso.
- **Flags e variáveis removidas:** `--login`, `PAPRIKA_LOGIN`, `--insecure-no-auth`, `--token-stdin`, `PAPRIKA_TOKEN` e `?token=`.
- **Atualizando um banco 1.x em texto claro:**
  1. Inicie o Paprika 2.0 apontando para o seu `paprika.db` existente (ex.: `paprika serve --db paprika.db`).
  2. Abra o canvas no navegador (no Docker, rode `docker compose exec paprika /app/paprika setup-link` e abra o link exibido).
  3. Conclua o assistente de configuração do dono: o Paprika cria `<db>.keys`, cifra `paprika.db` no lugar, valida integridade e contagem de documentos e mantém uma cópia `0600` pré-criptografia (`paprika.db.plain-<timestamp>.bak`) até você apagá-la em **Ajustes › Segurança**.
- **Reinícios sem interação (headless):** rode `paprika key-file --out /caminho/paprika.key --db paprika.db` uma vez e inicie com `paprika serve --key-file /caminho/paprika.key` (ou `PAPRIKA_KEY_FILE`).

### 2. Tokens por agente substituem `PAPRIKA_TOKEN`

- Crie tokens com escopo por agente (`ppk_…`, escopo `viewer`, `commenter` ou `editor`) em **Ajustes › Agentes**.
- Clientes MCP HTTP enviam `Authorization: Bearer <ppk_…>` para `/mcp`.
- `paprika mcp` (proxy stdio) sempre encaminha para um servidor em execução (`--url` ou `http://127.0.0.1:<port>/mcp`) usando `PAPRIKA_AGENT_TOKEN`. As flags `--no-ui`, `--insecure-no-auth`, `--db`, `--doc`, `--host` e `--web` foram removidas de `paprika mcp`.
- `paprika verify --publish` e `paprika verify publish` leem `PAPRIKA_AGENT_TOKEN` por padrão (no lugar de `PAPRIKA_TOKEN`).

### 3. Comunidade, Fontes Web e Atualizações 100% pela interface

- **Flags e variáveis removidas:** `--federation-listen`, `PAPRIKA_FEDERATION_LISTEN`, `PAPRIKA_FEDERATION_URL`, `PAPRIKA_FEDERATION`, `PAPRIKA_FEDERATION_ALLOW_PRIVATE`, `PAPRIKA_EXPLORE`, `PAPRIKA_EXPLORE_BOOTSTRAP`, `PAPRIKA_WEB_FONTS`, `PAPRIKA_UPDATE_CHECK`.
- Configure Federação e Explorar em **Ajustes › Comunidade** (com hot-reload sem reiniciar), Fontes Web em **Ajustes › Fontes** e Verificação de Atualizações em **Ajuda › Sobre o Paprika**.

### 4. Renderizador automático e limpeza de legado

- O menu do renderizador oferece **Automático** (padrão: Vulkan nativo no desktop Linux → WebGPU em hardware → DOM) e **Modo compatibilidade (DOM)**.
- Removidos `PAPRIKA_DESKTOP_GPU_ALLOW_SOFTWARE`, `PAPRIKA_DESKTOP_GPU_TIMINGS`, `?transition=`, `?renderer=wasm` e aliases legados da CLI 1.x (`import-file`, `--dir`, etc.).
