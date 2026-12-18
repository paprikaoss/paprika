[🇺🇸 English](../../SECURITY.md) | 🇧🇷 Português

# Política de segurança

## Versões suportadas

As correções de segurança entram na `main` e saem no próximo lançamento da linha 1.x mais nova: um patch (`1.0.1`) quando a correção não pode esperar a próxima minor. Versões anteriores não recebem patch; não há branches de release mantidas. Atualizar dentro da 1.x mantém seus dados e o contrato do MCP ([estabilidade do contrato](mcp.md#estabilidade-do-contrato-1x)).

| Versão | Suportada |
|---|---|
| lançamento `1.x` mais novo | ✅ |
| `main` | ✅ |
| lançamentos `1.x` anteriores | ❌ (atualize para o mais novo) |
| `0.x` | ❌ |

## Como reportar uma vulnerabilidade

**Não abra issue, discussão ou pull request público para um problema de segurança.**

Reporte de forma privada pelo **Private Vulnerability Reporting** do GitHub:

1. Abra a [aba Security](https://github.com/paprikaoss/paprika/security) do repositório.
2. Clique em **Report a vulnerability** (ou abra [um novo rascunho de advisory](https://github.com/paprikaoss/paprika/security/advisories/new) direto).
3. Preencha o formulário. O relato fica visível só para você e para o mantenedor.

Um bom relato traz:

- o componente afetado (`server`, `packages/e2e`, `packages/core`, `apps/web`, `crates/…`) e o commit;
- como o Paprika foi iniciado (comando, flags como `--host`, MCP por stdio ou HTTP);
- passos para reproduzir ou uma prova de conceito;
- o impacto esperado (o que o atacante ganha e de onde: mesma máquina, rede local, uma página aberta no navegador, um documento malicioso, um cliente MCP).

## O que esperar

Este é um projeto open source pessoal, mantido no melhor esforço. As metas são:

- confirmação de recebimento em até **7 dias**;
- avaliação inicial (aceito, precisa de mais informação ou fora do escopo) em até **14 dias**;
- correção, ou mitigação documentada, assim que possível para relatos aceitos, combinada com você antes de qualquer publicação.

Depois da correção, o problema é divulgado por um GitHub Security Advisory. Você recebe o crédito, a menos que prefira o contrário.

## Modelo de ameaça e escopo

O Paprika é uma ferramenta **local**: um dono, uma instância, numa máquina que o dono controla. Ele tem dois modos, e o modelo de ameaça depende de qual está rodando.

| | Sem login (o padrão hoje) | Com login (`serve --login`, experimental) |
|---|---|---|
| Quem usa a API | quem alcança a porta (só o loopback por padrão); com `PAPRIKA_TOKEN`, só quem tem o token | o dono depois da senha; agentes com token próprio, dentro do escopo; ninguém enquanto travado (`423`) |
| Dados em repouso | arquivo SQLite e pasta do time em texto claro | instâncias novas: banco e pasta do time cifrados; o chaveiro pede a senha ou um código de recuperação |
| Backups | cifrados com `age` | cifrados com `age`; a chave fica no chaveiro |

### O que protege o quê

- **Rede.** O servidor faz bind em `127.0.0.1` por padrão e valida os cabeçalhos `Host` e `Origin` para bloquear DNS rebinding e CSRF de páginas abertas no navegador. Com `PAPRIKA_TOKEN` definido, toda superfície (`/api/*`, `/ws`, `/mcp` e o app) o exige, como `Authorization: Bearer` ou como um cookie do navegador derivado dele. O `serve` recusa `--host` fora do loopback sem ele, a menos que se passe `--insecure-no-auth`.
- **Login** ([README do servidor](../../server/README.pt-BR.md#login-experimental), [ADR 0015](adr/0015-acesso-criptografia-backups.md), [ADR 0021](adr/0021-conta-chaves-backups.md)). O servidor sobe travado. O dono destrava com a senha (e código TOTP de 6 dígitos quando o 2FA está ativo, ou um código de recuperação de uso único) e recebe um cookie de sessão `HttpOnly` e `SameSite=Strict`. Depois de 5 erros as tentativas ficam mais lentas. A primeira configuração fica reservada ao primeiro navegador do loopback por 30 minutos. Agentes usam tokens próprios (`ppk_…`, guardados como hash) cujo escopo (leitor, comentarista, editor) é checado em toda chamada MCP. Travar encerra todas as sessões de navegador e da CLI e para os agentes.
- **Sessões da CLI** (PAP-A-224). Com login e 2FA ativos, comandos locais da CLI que leem dados cifrados ou chaves do chaveiro exigem senha + TOTP na primeira execução. Enquanto o servidor local permanece destravado, um token aleatório efêmero de sessão da CLI (hash só na memória do servidor, salvo em `<db>.cli-session` com modo `0600` e sem nenhuma chave do cofre ou do banco) permite que as execuções seguintes reutilizem chaves operacionais permitidas (`db`, `publisher`, `backup`) pelo loopback sem pedir novamente. Travar o servidor, reiniciar, trocar a senha, ativar 2FA ou usar um código de recuperação invalida e apaga o token na hora. A chave mestra do cofre (`paprika key-file`) nunca é servida por HTTP.
- **Chaveiro** (`<db>.keys`, modo `0600`). Chaves aleatórias (banco, identidade do time, dados do time, backup) ficam num cofre cifrado com XChaCha20-Poly1305. A chave do cofre é embrulhada pelo Argon2id(senha) e por cada um dos 6 códigos de recuperação. A senha nunca é a chave em si, então trocá-la não recifra os dados.
- **Banco em repouso.** Com login, uma instância nova cria o banco SQLite por uma VFS que cifra ([Adiantum](https://github.com/ncruces/go-sqlite3/tree/main/vfs/adiantum)): o arquivo principal, o journal e o WAL são cifrados, e tabelas temporárias ficam na memória. O Adiantum preserva o tamanho e é determinístico: esconde o conteúdo, mas quem guarda várias cópias do arquivo vê quais blocos de 4 KiB mudaram, e ele **não** detecta adulteração (um bloco alterado vira lixo ao decifrar, em vez de falhar).
- **Pasta do time em repouso.** No modo cifrado o sidecar sela o log de operações, o `team.json` e o `invites.json` com XChaCha20-Poly1305 sob a chave `team.data`, amarrada ao nome do arquivo. Uma linha alterada é recusada.
- **Backups.** Os arquivos são cifrados com `age` para a chave pública de backup e levam o chaveiro selado, então abrem com a senha ou com um código de recuperação. O `age` não prova quem fez o arquivo: quem tem a chave pública (`<db>.backup-pub`) consegue gerar um, então restaure só backups que você fez.
- **Arquivo de chave** (`paprika key-file`, `serve --key-file`). Guarda a chave do cofre, para o servidor subir destravado sem ninguém no teclado (o navegador ainda pede a senha). Só é aceito numa instância já configurada com banco cifrado, e só com modo `0600` (ou mais restrito). Quem lê o arquivo abre tudo o que o chaveiro protege: ele troca a proteção em repouso por reinícios sem ninguém. Deixe-o fora dos backups e longe da pasta do banco. Trocar a senha não o revoga; apague o arquivo.
- **Lembrar neste computador** (só no app desktop, desligado por padrão). A mesma chave do cofre, guardada no chaveiro do SO (Chaveiro, Gerenciador de Credenciais, Secret Service) em vez de um arquivo, para a janela do app abrir sem a senha. Quem usa a sua sessão do SO abre os dados; outros navegadores no computador continuam pedindo a senha, porque só a janela do app tem o segredo da abertura que deixa o servidor entrar com ela. A chave passa entre o shell e o servidor pelos pipes do processo, nunca pelo disco nem pelos logs. **Esquecer neste computador** apaga a entrada; trocar a senha não.

### Lacunas conhecidas

- Bancos criados antes do login seguem em texto claro até o dono cifrar (`POST /api/auth/encrypt`, PAP-A-187), o que também apaga os arquivos `key` antigos em texto claro da pasta do time. A cópia em texto claro que fica (`<db>.plain-*.bak`) lê como o banco antigo: apague depois de conferir os workspaces. O `addrs.json`, o arquivo de permissão dos agentes e um `<db>.backup-key` antigo seguem em texto claro.
- Enquanto destravado, as chaves e o banco aberto ficam na memória do servidor. Travar encerra as sessões, mas o banco segue aberto até o processo parar. Swap, core dumps e inspeção de memória pelo mesmo usuário ou pelo root não são tratados.
- Clientes MCP (agentes) são confiáveis para editar dentro do escopo, mas a entrada deles é validada (schemas zod no TypeScript, checagens equivalentes no Go) e toda escrita é uma transação atômica.
- Screenshots e exportações raster são desenhados pelo sidecar `paprika-render`, que não baixa nada; o servidor não embute nem executa Chromium (`import_html` com `computed: true` usa o parser de CSS embutido). O servidor sai para a rede sozinho em dois casos: arquivos de fonte do Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) na primeira vez que uma família diferente da Inter é desenhada, o que pode ser desligado em **Configurações › Fontes**, e a checagem de versão nova, desligada por padrão e controlada em **Sobre o Paprika**. Federação e Explorar são opt-in e têm páginas próprias.

**Dentro do escopo**, por exemplo:

- contornar as checagens de Host/Origin, ou alcançar o servidor a partir de uma página web ou de outra origem;
- com `PAPRIKA_TOKEN` definido, ler ou alterar dados por qualquer superfície sem o token ou o cookie de acesso;
- com login, usar a API travada, sem sessão ou com um token de agente além do escopo; tomar a primeira configuração a partir de outro navegador; testar senhas mais rápido do que a espera documentada permite;
- com login, ler o conteúdo de um banco cifrado, de um arquivo selado do time, do chaveiro ou de um backup sem a senha, um código de recuperação ou o arquivo de chave (por exemplo, de um disco roubado ou de uma pasta copiada com o servidor desligado);
- um `.paprika.json`, chamada MCP ou mensagem WebSocket forjada que leve a execução de código, acesso a arquivos fora do documento/banco, injeção de script no canvas ou no HTML/TSX exportado, ou a um crash que corrompa dados;
- path traversal ou escrita arbitrária de arquivos na CLI, no `import`/`export` ou no store;
- SSRF ou leitura de arquivos locais pelo pipeline de screenshot além do download documentado de imagens `https://`;
- SQL injection ou corrupção de dados no armazenamento SQLite do servidor Go.

**Fora do escopo**:

- qualquer coisa que exija rodar com `--insecure-no-auth`, ou publicar a porta do Docker fora do loopback sem `PAPRIKA_TOKEN`, em rede não confiável: isso está documentado como inseguro;
- num computador com `PAPRIKA_TOKEN` definido, o primeiro navegador local (loopback) que abre o app depois da subida recebe o cookie de acesso: outro usuário local da mesma máquina que abra antes fica com esse acesso;
- um atacante que controla sua conta de usuário ou o root enquanto o Paprika roda ou está destravado, ou que consegue ler o arquivo de chave, uma chave lembrada no chaveiro do SO, a configuração do cliente MCP ou um banco em texto claro;
- as lacunas listadas acima (quais blocos mudaram num banco cifrado, adulteração que só embaralha dados, backups forjados com a chave pública);
- negação de serviço por documentos enormes enviados por um cliente local confiável;
- vulnerabilidades em dependências de terceiros sem impacto demonstrado no Paprika: reporte essas no projeto de origem.

## Porto seguro

Pesquisa de boa-fé que siga esta política, fique na sua própria máquina e nos seus dados e dê um prazo razoável para correção antes da divulgação não será perseguida nem denunciada pelo mantenedor.
