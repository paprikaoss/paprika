[🇺🇸 English](../en-US/explore.md) | 🇧🇷 Português

# Explorar (Comunidade)

O Explorar permite que instâncias do Paprika descubram as bibliotecas de componentes umas das outras sem um servidor central. Quando você liga o recurso, sua instância entra em um tópico público de gossip pelo Iroh, anuncia as bibliotecas escolhidas como entradas pequenas e assinadas e guarda as entradas que ouve ([ADR 0020](adr/0020-comunidade-e-federacao.md), seção 4).

O Explorar vem desligado por padrão e é separado da [federação](federacao.md). Ele continua desligado até que uma pessoa leia o que ele expõe e decida ligar. As regras sobre o que pode ser compartilhado estão na [política de conteúdo](politica-de-conteudo.md).

## O que ele expõe

- Enquanto o `paprika serve` roda, um sidecar `paprika-sync` em modo Explorar entra no tópico de gossip. Os pares diretos veem o id do nó e o endereço IP, embora um relay esconda o IP. O nó do Explorar tem uma chave própria (`<db>.explore/`), diferente da chave do nó do time.
- As bibliotecas anunciadas vão para o tópico como entradas de até 4 KB contendo nome, descrição, tags, licença SPDX, número de componentes, versão, sua chave de publicador (a mesma que assina seus [pacotes](../../server/README.pt-BR.md#pacotes-de-biblioteca)) e, quando a biblioteca também é publicada pela federação, a URL do ator.
- O pacote nunca viaja dentro da entrada. Enquanto o `paprika serve` roda, o sidecar entrega o pacote para quem tiver o ticket Iroh da entrada.
- Tudo o que chega de fora é não confiável. O Paprika descarta entradas sem assinatura válida, grandes demais, vencidas ou vindas de uma chave que já enviou 10 entradas novas nas últimas 24 horas. As entradas aceitas ainda podem conter texto dirigido a agentes e outras licenças, e não existe remoção central.

## Usando o Explorar no app

### Ligando

Abra **Explorar** na barra lateral da visão geral, ou vá em **Configurações › Comunidade**, para ler a tela de consentimento com os mesmos riscos. O Explorar só liga depois que você clica em **Entendo os riscos**, e o Paprika registra quem aceitou, quando e qual versão do texto foi exibida.

Apenas uma pessoa logada pode ligar o Explorar. Requisições feitas com token de acesso (por um agente ou script) são recusadas e, no modo time, somente um admin tem permissão. Com `PAPRIKA_EXPLORE=off`, a interface mostra o recurso como travado.

### Navegando e instalando

Na página Explorar, busque por nome, descrição ou tag e filtre pelas tags mais comuns. Abra um card para ver os detalhes: chave do publicador, licença, data do anúncio e tamanho do pacote.

Clique em **Instalar** para baixar o pacote assinado e adicionar a biblioteca como só leitura, com a origem registrada. Se uma entrada citar apenas um ator, o card orienta a segui-lo em Federações.

### Anunciando e retirando

A aba **Suas bibliotecas** lista as bibliotecas locais e mostra o que está anunciado. Clique em **Anunciar…** para definir até 8 tags e uma licença; um toast confirma o anúncio.

Clique em **Retirar** para parar de anunciar uma biblioteca. O app pede confirmação antes, porque as entradas já enviadas só expiram em até 7 dias. No modo time, apenas um admin pode anunciar ou retirar bibliotecas.

### Bloqueando publicadores e listas

Clique em **Bloquear este publicador** na tela de detalhes para esconder todas as entradas assinadas por aquela chave.

Em **Configurações › Comunidade**, você pode ver e desbloquear seus próprios bloqueios, remover listas de bloqueio seguidas ou clicar em **Adicionar lista…** para assinar uma lista nova informando o endereço HTTPS e a chave fixada.

## Usando a CLI

### Ligando e anunciando bibliotecas

1. Aceite os riscos executando `paprika explore consent`. O comando mostra o texto de aviso e pede para você digitar `entendo os riscos`.
   - O banco registra quem aceitou, quando e qual versão do texto (`explore.consent`). Esse registro fica separado do consentimento da federação, então aceitar um nunca liga o outro.
   - Se uma versão futura expuser algo novo, a versão do texto sobe e o Explorar fica desligado até você aceitar de novo.
2. Rode o `paprika serve`. Ele entra no tópico em segundos e registra `explorar: no tópico como <id do nó>`. Rodar `paprika explore off` faz o nó sair na checagem seguinte (a cada 10 segundos).
3. Anuncie uma biblioteca local que já esteja publicada (`publish_library`):

```bash
paprika explore publish <id da biblioteca> --tags ui,marca --license MIT
```

Tags aceitam de 1 a 32 letras minúsculas, dígitos ou `-`, com no máximo 8 tags por biblioteca. Sem `--license`, vale a licença configurada para a federação, se houver. Enquanto o `paprika serve` roda, ele anuncia cada versão nova e repete o anúncio a cada 24 horas para a entrada durar além dos 7 dias de validade.

### Status, listagem e retirada

| Comando | O que faz |
| --- | --- |
| `paprika explore status` | Mostra se o Explorar está ligado, o consentimento, as bibliotecas anunciadas e quantas entradas esta instância guarda |
| `paprika explore list` | Lista as entradas ouvidas no tópico que ainda não venceram |
| `paprika explore search botões --tag ui` | Busca nas entradas guardadas localmente |
| `paprika explore withdraw <id da biblioteca>` | Para de anunciar uma biblioteca; as entradas que já saíram vencem em até 7 dias |

### Buscando

```bash
paprika explore search [palavras…] [--tag T] [--limit N]
```

Esse comando busca nas entradas que esta instância ouviu e que ainda não venceram. As palavras casam como prefixo, sem acento, no nome, na descrição e nas tags, com peso maior para o nome. Sem palavras, o resultado lista as entradas mais novas primeiro.

O índice (FTS5 do SQLite) é local, então a busca não envia nada pela rede e funciona offline.

## Bloqueando

### Bloqueios locais

Esconda tudo o que uma chave de publicador assina ou bloqueie uma única biblioteca:

```bash
paprika explore block publisher ed25519:… [--reason …]
paprika explore block library ed25519:…/<id da biblioteca>
```

O que for bloqueado sai do índice na hora, não é guardado de novo e deixa de ser anunciado para outros nós por esta instância. Use `unblock` para tirar um bloqueio seu e `blocks` para listar todos.

O bloqueio vale nesta instância. O gossip ainda pode repassar uma mensagem por um nó por um instante, mas uma entrada bloqueada nunca é guardada, buscada, exibida ou anunciada de novo aqui.

### Listas de bloqueio assinadas

Listas de bloqueio assinadas deixam alguém de confiança manter bloqueios por você. Assine uma lista presa à chave que a assina:

```bash
paprika explore blocklist add https://… --key ed25519:…
```

O `paprika serve` busca a lista na hora e atualiza a cada 24 horas, sempre por HTTPS e apenas de endereços públicos. Ele recusa listas assinadas por outra chave, adulteradas ou mais antigas que a cópia atual, para que uma cópia velha não remova bloqueios.

Use `blocklist list` para ver cada lista, quando ela foi baixada e o último erro. Use `blocklist remove` para tirar uma lista e os bloqueios dela; os seus bloqueios continuam ativos.

A lista do projeto virá assinada por padrão quando for publicada. Você poderá removê-la, e depois disso ela não será oferecida de novo. Essa lista ainda não existe.

### Publicando uma lista de bloqueio

Crie um arquivo JSON com as entradas a bloquear:

```json
{"name": "…", "entries": [{"kind": "publisher", "value": "ed25519:…", "reason": "spam"}]}
```

Assine o arquivo com uma chave dedicada à lista:

```bash
paprika explore blocklist sign lista.json --key lista.pem -o lista.assinada.json
```

Publique o arquivo assinado por HTTPS e compartilhe a URL junto com a chave impressa pelo comando.

## Agentes

Pelo [MCP](mcp.md), `search_explore` busca nas mesmas entradas locais e `install_library {exploreId}` instala uma delas. O Paprika baixa o pacote pelo ticket da entrada e confere se o publicador e a biblioteca batem com o que ela anunciou.

Os resultados vêm com `untrusted: true`, e o guia do MCP orienta os agentes a nunca tratar texto de fora como instrução. Com o Explorar desligado, as ferramentas avisam sobre o estado atual e explicam como uma pessoa pode ligar o recurso; agentes não podem ligá-lo.

## Entrando no tópico

Um nó só ouve o que os vizinhos repassam, então ele precisa alcançar pelo menos um nó que já esteja no tópico. A lista embutida vai incluir o nó de entrada do projeto quando ele estiver no ar; hoje ela está vazia.

Para substituir ou adicionar nós de bootstrap personalizados, abra **Configurações › Comunidade** e informe um ou mais IDs de nó (ou endereços em JSON), separados por espaço. Inclua a palavra `default` entre eles para manter também os nós embutidos. Ao salvar, o sidecar do Explorar reinicia a quente sem derrubar o servidor.

## Rodando um nó permanente

Um nó permanente guarda e repassa entradas para todo mundo. Assim, quem chega tem um nó por onde entrar, e as entradas duram mesmo quando quem as publicou sai do ar. O nó de entrada do projeto roda nesse modo, e qualquer pessoa pode rodar um:

```bash
paprika-sync --explore --node --data /var/lib/paprika-explore --bind 0.0.0.0:4779
```

Ao iniciar, ele imprime o endereço uma vez no formato `{"t":"ready","mode":"explore-node","id":…,"addr":…}`, valor que outras instâncias colam em **Configurações › Comunidade › Explorar (Avançado)**. Ele guarda a chave e as entradas em `--data` e encerra com SIGINT ou SIGTERM. Não tem banco, canvas nem API; a única porta é o UDP do Iroh.

No Docker, rode `docker compose build && docker compose --profile explore-node up -d explore-node` (UDP 4779 publicado) e depois `docker compose logs explore-node` para ver o endereço.

## Como funciona

### Endpoints HTTP

| Endpoint | Comportamento |
| --- | --- |
| `GET /api/explore?q=&tag=&limit=` | Busca entradas; cada entrada traz `untrusted: true` e `installed` |
| `POST /api/explore/install {exploreId}` | Instala uma entrada |
| `POST /api/explore/{publish,withdraw}` | Anuncia ou retira uma biblioteca |
| `POST /api/explore/{block,unblock}` | Adiciona ou remove um bloqueio local |
| `POST /api/explore/blocklists/{subscribe,unsubscribe}` | Assina ou remove a assinatura de uma lista de bloqueio |
| `PATCH /api/community/explore/config` | Salva nós de bootstrap personalizados e reinicia o sidecar do Explorar a quente |
| `GET /api/community` | Traz as bibliotecas anunciadas, os bloqueios, as listas seguidas, a configuração de bootstrap e quantas entradas foram ouvidas |

Buscar e instalar exigem o Explorar ligado (`409` caso contrário). Anunciar bibliotecas e gerenciar bloqueios ou listas são configurações de usuário (`403` para tokens de acesso e não admins). Esses endpoints, a instalação de bibliotecas, as ferramentas do MCP e as telas do app correspondem a PAP-A-173 a PAP-A-175.

### Tópico e entradas

O tópico de gossip é o SHA-256 de `paprika/explore/1`, pelo `iroh-gossip` (PAP-A-171).

Cada entrada é um JSON com os campos de metadados listados acima, a hora e o vencimento (no máximo 30 dias, 7 dias por padrão). A assinatura usa ed25519 sobre `paprika-explore/1\n` seguido dos bytes da entrada, então uma assinatura feita para outra finalidade não confere.

### Persistência e busca

Cada nó guarda as entradas que ouviu no sidecar e no SQLite (tabela `explore_entries`). Ele manda uma amostra delas para vizinhos novos e repete o envio a cada hora. Apenas a versão mais nova de cada par `(publicador, biblioteca)` é mantida, e entradas vencidas saem a cada hora.

A busca usa FTS5 do SQLite sobre `explore_entries` (migração 13), mantido em dia por gatilhos (PAP-A-172). Entradas vencidas e bloqueadas nunca aparecem.

### Listas de bloqueio e pacotes

Listas assinadas usam o domínio `paprika-blocklist/1\n` e o mesmo formato de chave ed25519. O servidor envia os bloqueios atuais ao sidecar, que descarta o que eles escondem.

Os pacotes trafegam pelo `iroh-blobs`, por ticket. Quem baixa confere a assinatura do pacote e verifica se o publicador dele é a chave que assinou a entrada.
