[🇺🇸 English](../en-US/code-signing-policy.md) | 🇧🇷 Português

# Política de assinatura de código

Assinatura de código gratuita fornecida por [SignPath.io](https://signpath.io), certificado pela [SignPath Foundation](https://signpath.org) (*Free code signing provided by SignPath.io, certificate by SignPath Foundation*).

## Escopo

Esta política cobre os artefatos oficiais de lançamento do app desktop Windows do Paprika (`paprikaoss/paprika`):

- Instalador NSIS Windows x64 (`*-setup.exe`)
- Executáveis Windows empacotados (`paprika-desktop.exe`, `paprika.exe`)

Somente binários compilados de forma transparente a partir de tags oficiais no GitHub Actions ([`release-desktop.yml`](../../.github/workflows/release-desktop.yml)), em runners hospedados pelo GitHub (`windows-latest`), são enviados para assinatura. Binários compilados localmente e softwares de terceiros nunca são assinados com este certificado.

Além da assinatura Authenticode para lançamentos Windows, cada versão desktop publica `SHA256SUMS` unificado, bundles Sigstore Cosign sem chave (`SHA256SUMS.sigstore.json`), um SBOM SPDX (`sbom-desktop.spdx.json`) e attestations de proveniência de build do GitHub ([Lançamentos](lancamento.md#pacotes-desktop-prévia)).

## Papéis da equipe

- **Committers e revisores:** [Leonardo Moraes (`@leonardo-moraes360`)](https://github.com/leonardo-moraes360), proprietário da organização [`paprikaoss`](https://github.com/paprikaoss). Toda alteração na `main` passa por pull requests protegidos pela CI ([CI](ci.md)).
- **Aprovadores:** [Leonardo Moraes (`@leonardo-moraes360`)](https://github.com/leonardo-moraes360). Autenticação multifator (MFA) é obrigatória nas contas do GitHub e do SignPath, e a assinatura de lançamentos exige aprovação explícita do mantenedor.

## Política de privacidade

Este programa não transfere nenhuma informação para outros sistemas em rede, salvo quando solicitado explicitamente pelo usuário ou pela pessoa que o instala ou opera (*This program will not transfer any information to other networked systems unless specifically requested by the user or the person installing or operating it*).

O Paprika é uma aplicação local-first que guarda os designs em um banco SQLite local e escuta em loopback (`127.0.0.1`) por padrão, sem contas, analytics nem telemetria. Conexões de rede de saída só acontecem nos casos explícitos documentados em [SECURITY.md](SECURITY.md):

- Download de arquivos de fonte no Google Fonts quando um documento usa uma família além da Inter (desativável em **Configurações › Fontes**).
- Consulta à API pública de releases do GitHub quando o usuário ativa manualmente o aviso de nova versão (desligado por padrão, anônimo e sem dados de workspaces).
- Sincronização P2P de time ([Sincronização do time](sincronizacao-time.md)), [Federação](federacao.md) e [Explorar](explorar.md), todos estritamente opt-in e inativos enquanto não forem habilitados pelo usuário.

## Reportar problemas

Para reportar uma vulnerabilidade de segurança ou suspeita de binário assinado não autorizado ou comprometido, siga [SECURITY.md](SECURITY.md) via GitHub Private Vulnerability Reporting.
