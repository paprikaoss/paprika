[🇺🇸 English](../en-US/federation.md) | 🇧🇷 Português

# Federação (F2P)

O Paprika pode publicar bibliotecas de componentes no fediverso por ActivityPub ([ADR 0020](adr/0020-comunidade-e-federacao.md)). Outras instâncias do Paprika podem segui-las e instalá-las, e quem está no Mastodon ou no GoToSocial pode seguir uma biblioteca para ver as versões novas como posts.

A federação vem **desligada por padrão**. Ela continua desligada até uma pessoa ler o que ela expõe e decidir ligá-la.

## O que ela expõe

Ligar a federação ativa um listener dedicado de ActivityPub (PAP-A-169) e permite que a instância busque dados em servidores externos.

### Dados públicos e retirada

Qualquer pessoa na internet lê o que você publica fora: nome, descrição, notas de versão e pacotes `.paprika-lib` da biblioteca. A publicação é por biblioteca. Uma biblioteca que veio de fora nunca é republicada a partir da sua instância.

Retirar uma biblioteca faz as URLs dela responderem `410 Gone`. Cópias que já saíram não são apagadas em lugar nenhum, e não existe remoção central.

### Isolamento de rede e rotas do listener

O listener de federação roda separado do servidor principal. O canvas, `/api`, `/ws` e `/mcp` não existem nele e continuam em `127.0.0.1`.

O listener expõe apenas estas rotas:

- `/.well-known/webfinger`, `/.well-known/nodeinfo` e `/nodeinfo/2.1`
- `/fed/actor` (o ator da instância)
- `/fed/libraries/<handle>` (um ator `Service` por biblioteca publicada fora, com o outbox, um `LibraryVersion` e uma `Note` de prévia por versão, e os pacotes `.paprika-lib` assinados)

As inboxes recebem atividades de qualquer servidor. O Paprika checa a assinatura HTTP de cada atividade recebida contra a chave de quem enviou, buscada uma vez e guardada em cache. Você pode bloquear um domínio ou ator com `paprika federation block`.

Seguir uma biblioteca em outro servidor faz esta instância buscar documentos e pacotes naquele servidor, que vê o seu endereço. O Paprika busca apenas URLs `https` em endereços públicos, para que um documento de fora não aponte requisições para a sua rede local.

### Chaves e assinatura

Cada ator de biblioteca publicada tem a própria chave RSA-2048, porque o Mastodon e o GoToSocial não aceitam chaves ed25519 de ator. As chaves ficam no banco de dados e, por isso, ficam cifradas em repouso com o login.

Os pacotes são assinados com a sua chave de publicador. Com login ativado, ela fica no chaveiro; senão, fica em `<db>.publisher-key`. Todo backup inclui essa chave (veja o [README do servidor](../../server/README.pt-BR.md#pacotes-de-biblioteca)).

## Ligar

### Passos de configuração

1. Aceite os riscos.
   - No app: clique em **Federações (F2P)** na barra lateral do overview (ou abra **Configurações > Comunidade**, com login), leia o aviso de riscos, marque **Entendo os riscos** e ligue.
   - Pela linha de comando: rode `paprika federation consent`, leia o texto e digite `entendo os riscos`.
   - Só uma pessoa pode ligar a federação. Pedidos com cabeçalho `Authorization` (um agente ou um script com o token de acesso) são recusados. Com login ativado, só vale uma sessão autenticada no navegador, e no modo time só um admin pode ligar.
   - O banco registra quem aceitou, quando e qual versão do texto foi aceita. Se uma versão futura do Paprika expuser algo novo, essa versão sobe e o listener fica desligado até você aceitar de novo.

2. Publique uma biblioteca fora:

   ```bash
   paprika federation publish <id da biblioteca> --handle marca --license CC-BY-4.0 --author "Seu nome"
   ```

   A biblioteca precisa ser local e já estar publicada (`publish_library`). O handle aceita de 1 a 30 letras minúsculas, dígitos ou `_`, então `marca` vira `@marca@seu.dominio`.

3. Configure o endereço público HTTPS em **Configurações › Comunidade**:

   Informe a URL pública `https://` (e, se quiser, ajuste o endereço de escuta do listener ActivityPub; padrão `127.0.0.1:4778`, ou `0.0.0.0:4778` no Docker). Salvar ou limpar o endereço sobe ou derruba o listener na hora, sem reiniciar o servidor. Fora do Docker, o listener aceita apenas loopback para exigir proxy reverso com TLS na frente.

4. Coloque TLS na frente do listener (veja [Expor](#expor)). A URL pública precisa usar `https://`, a não ser `localhost` e `*.test`, para testes.

### Gerenciar a federação no app

Depois de ligada, a página **Federações** na barra lateral do overview (PAP-A-173) mostra o listener, a fila de entregas e três abas:

- **Seguindo**: seguir uma biblioteca por handle, buscar atualizações agora ou deixar de seguir.
- **Publicadas**: publicar fora uma das suas bibliotecas locais com handle e licença, ou retirar uma publicação.
- **Bloqueios**: gerenciar domínios e atores bloqueados.

No editor, **Importar › Origem** também permite seguir uma biblioteca por handle, ou leva ao aviso de riscos com a federação desligada. O botão **Desligar** fica na página **Federações** e em **Configurações > Comunidade**.

### Outros comandos da CLI

- `paprika federation status`: mostra se a federação está ligada, o registro do aceite, as bibliotecas publicadas fora, as bibliotecas seguidas, os bloqueios e quantas entregas esperam na fila.
- `paprika federation withdraw <id da biblioteca>`: retira uma biblioteca.
- `paprika federation off`: desliga a federação. O listener para de responder na hora (`503`) até um novo aceite.

### API HTTP local

A interface do app usa estas rotas locais:

- `GET /api/community`
- `POST /api/community/{explore|federation}/consent` com `{version, understood: true}`
- `POST /api/community/{explore|federation}/off`
- `PATCH /api/community/federation/config` com `{publicUrl, listenAddr}`
- `POST /api/federation/{follow|unfollow|poll|publish|withdraw|block|unblock}`

## Ser seguido

Com o listener ligado, qualquer pessoa pode seguir uma biblioteca publicada fora como uma conta comum (PAP-A-170). Procure `@marca@fed.exemplo.org` no Mastodon ou no GoToSocial e siga. O Paprika aceita na hora, sem pedir aprovação.

Cada versão nova publicada (`publish_library`) chega aos seguidores em segundos:

- Outro Paprika recebe uma atividade `Create` com o `LibraryVersion` e instala o pacote.
- O Mastodon, o GoToSocial e os demais servidores recebem uma atividade `Create` com a `Note` de prévia, exibida como post.

Nome ou descrição novos saem como `Update`. Retirar a biblioteca envia um `Delete`, e o Mastodon e o GoToSocial apagam a conta e os posts dela.

### Fila de entregas e contagem de seguidores

As entregas pendentes esperam numa fila no banco de dados. Quando uma entrega falha, o Paprika tenta de novo com uma espera crescente (começando em 30 segundos e dobrando até 12 horas) por cerca de dois dias. Um servidor que responde `4xx` (fora `408` e `429`) não é tentado de novo.

`GET /fed/libraries/<handle>/followers` mostra quantos seguem, nunca quem.

## Seguir uma biblioteca

Rode `paprika federation follow @marca@fed.exemplo.org` para achar o ator da biblioteca, trazer a versão mais nova na hora e mantê-la em dia. A biblioteca instalada fica só leitura e é checada pela assinatura como qualquer [pacote](../../server/README.pt-BR.md#pacotes-de-biblioteca).

Rode `paprika federation unfollow @marca@fed.exemplo.org` para deixar de seguir. Quando há endereço público, o Paprika envia um `Undo`. A biblioteca fica aqui, só leitura, com a origem intacta. Quando o autor retira uma biblioteca, o `status` mostra que ela foi retirada e a cópia fica.

### Push e polling

O modo como novas versões chegam depende de a sua instância ter ou não um endereço público:

- Com endereço público configurado em **Configurações › Comunidade**, o `serve` envia um `Follow` assinado pelo ator da instância e as versões novas chegam pela inbox. O Paprika também lê o outbox uma vez por dia, caso alguma entrega se perca.
- Sem endereço público, nada é enviado. Enquanto o `serve` roda, ele lê o outbox de cada biblioteca seguida a cada 30 minutos. Rode `paprika federation poll` para ler todos agora.

### Verificação de assinatura

O Paprika só instala uma versão quando ela está assinada pela chave que a biblioteca já segue, ou por uma que recebeu a passagem dela ([confiança](adr/0020-comunidade-e-federacao.md)). Qualquer outra assinatura é recusada e aparece como `lastError` no `status`.

### Seguir por um agente (MCP)

Um agente segue pelo MCP com `follow_library {actor}` (PAP-A-175, [MCP](mcp.md)). Isso exige o mesmo consentimento humano: com a federação desligada, a ferramenta responde como uma pessoa liga. O retorno traz `untrusted: true`.

## Bloquear

Você pode bloquear um domínio inteiro ou um único ator pela CLI (ou na aba **Bloqueios**):

- `paprika federation block domain spam.exemplo` recusa toda atividade desse domínio e dos subdomínios, tira as contas dele dos seus seguidores e para de seguir as bibliotecas dele.
- `paprika federation block actor https://spam.exemplo/users/x` faz o mesmo para um ator.
- `unblock` desfaz os dois bloqueios.

O Paprika checa os bloqueios antes de buscar qualquer chave remota.

## Expor

O listener fala HTTP simples no loopback. Coloque na frente um proxy reverso com TLS ou um túnel, e aponte só as rotas de federação para ele. Nunca aponte para a porta 4777.

### Docker Compose

O serviço opcional `federation-proxy` (Caddy, com certificado automático da Let's Encrypt) só sobe com o profile `federation`:

```bash
PAPRIKA_FEDERATION_DOMAIN=fed.exemplo.org \
docker compose --profile federation up -d
```

Em seguida, abra **Configurações › Comunidade**, ligue a Federação e salve `https://fed.exemplo.org` como endereço público HTTPS. O listener sobe a quente em `0.0.0.0:4778` dentro da rede Docker.

O domínio precisa apontar para o host, com as portas 80 e 443 abertas. A porta 4778 nunca é publicada no host.

### Proxy reverso ou túnel

Se usar seu próprio proxy, encaminhe `https://fed.exemplo.org/*` para `http://127.0.0.1:4778`. Mantenha o cabeçalho `Host`, para o WebFinger responder por `acct:<handle>@fed.exemplo.org`.

Um túnel (Cloudflare Tunnel, Tailscale Funnel e afins) funciona do mesmo jeito. Informe o endereço do túnel como endereço público HTTPS em **Configurações › Comunidade**.

### Limites e cache do listener

O listener aplica limites e cabeçalhos próprios:

- Cerca de 30 requisições por segundo por endereço de cliente (atrás de um proxy, isso vira um limite para o listener inteiro).
- Corpos de 1 MiB, cabeçalhos de 16 KiB e timeouts curtos.
- `nosniff` e `default-src 'none'` em toda resposta.

As respostas podem ficar em cache por 5 minutos, e os pacotes por uma hora.
