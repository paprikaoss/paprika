[🇺🇸 English](../../ROADMAP.md) | 🇧🇷 Português

# Roadmap

Para onde o Paprika vai, em três horizontes. Esta página é a versão curta: cada linha aponta para o [backlog](backlog.md), que tem o escopo, as fatias e o status. As releases são feitas à mão, só com o ok do mantenedor, por isso não há datas aqui. Revisto em 2026-12-21. Os mesmos itens estão no [projeto Paprika roadmap](https://github.com/users/leonardo-moraes360/projects/1), com uma vista Roadmap.

## Entregue na 2.x

- **`v2.0.0` (2026-12-18):** zero feature flags de produto (ADR 0028), login do dono e criptografia em repouso (SQLite Adiantum) obrigatórios, tokens por agente com escopo (`ppk_…`), configurações 100% via UI para Comunidade / Web Fonts / Atualizações, renderizador automático no canvas (`Vulkan Linux → WebGPU → DOM`) com Modo de compatibilidade (DOM), gerenciamento de time em Configurações › Time, SDK oficial de MCP em Go (ADR 0027), melhorias de UX no canvas e inspetor (PAP-A-053, PAP-A-054, PAP-A-090, PAP-A-094) e 100% dos budgets de desempenho enforced ([atualizando para a v2.0](atualizando-v2.md)).
- **`v2.1.0` (2026-12-20):** menu suspenso de perfil no Overview com Sair e trava do banco cifrado (PAP-A-228), cache de serialização de snapshots por versão no servidor (PAP-A-074), desempenho da árvore de 5.000 camadas (PAP-A-085), ergonomia do MCP (PAP-A-028, PAP-A-030, PAP-A-038, PAP-A-043..046, PAP-A-048, PAP-A-050), apontamentos relacionados com snapshot da região (PAP-A-044) e avaliação de QUIC/WebTransport (PAP-A-075).
- **`v2.2.0` (2026-12-21):** modos de mesclagem e múltiplos preenchimentos por nó (PAP-A-102), preenchimentos de imagem/padrão/ruído (PAP-A-103), eixos de fontes variáveis, recursos OpenType, itálico e altura de linha `auto`, transformações 3D e perspectiva (PAP-A-104, ADR 0029), sprites em grupos e componentes, e a suíte pós-MVP completa de pixel art — ferramentas, round-trip `.aseprite`, grupos/slices/tilesets, pintura WASM nearest-neighbor e mesclagem CRDT por tile de 16×16 (PAP-A-116). Veja o [changelog](CHANGELOG.md).

## Agora: assinatura/OTA do desktop e polimento de infra (2.x)

100% do backlog P0/P1/P2, das Trilhas P3 2–4 e do polimento do Overview (incluindo `PAP-A-076`) foram entregues. Trilhas 2.x ativas restantes no [backlog](backlog.md):

- **Assinatura, OTA assinado e distribuição do desktop (credenciais do mantenedor):** provisionar `TAURI_SIGNING_PRIVATE_KEY` + `PAPRIKA_UPDATER_PUBKEY` para manifestos OTA assinados (sobra do PAP-A-161); notarização macOS, assinatura Windows, Windows ARM, tap do Homebrew e winget (sobra do PAP-A-141); verificação de GPU no WebKit Linux (PAP-A-139).
- **Runner GPU de hardware na CI (infraestrutura do mantenedor):** registro opcional de um runner GPU próprio/em nuvem via `PAPRIKA_GPU_RUNNER` para o job `gpu-hardware` já conectado na CI (sobra do PAP-A-106). *(Cabeçalho superior do overview PAP-A-076 ✅; pendências de Docker e CI PAP-A-091 ✅.)*

## Próximo (2.x — fila de capacidades P3)

Capacidades exploratórias de criação, layout e fluxo das tabelas do [backlog](backlog.md), puxadas conforme priorização:

- **Profundidade de layout e vetores:** tokens de contêiner/breakpoint e frames responsivos, encaixe e guias para pontos, vector networks / espelhar / shape builder.
- **Shaders e mídia:** camadas de efeito procedurais restantes (mesh gradient, halftone, warp), filtros de distorção de imagem, export de vídeo de frames animados e embeds.
- **Fluxo de desenvolvimento e workspace:** abas para arquivos abertos, dados ao vivo, diff visual entre versões para CI, componentes de código e painel de scripts/plugins.

## Depois

- **3.0 (breaking):** remoção dos aliases ocultos restantes de ferramentas MCP consolidadas e avaliação de cópias preguiçosas de componentes quando justificado.

## Como esta página muda

A ordem vem da [ordem de prioridade do backlog](backlog.md#ordem-de-prioridade-pós-22-2026-12-21). Quando o backlog é repriorizado, esta página muda no mesmo pull request, e os itens do projeto são atualizados junto. Ideias e bugs entram pelas [issues](https://github.com/paprikaoss/paprika/issues/new/choose).
