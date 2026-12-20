[🇺🇸 English](../../en-US/research/quic-http3-webtransport.md) | 🇧🇷 Português

# Avaliação: QUIC entre navegador e servidor (HTTP/3 e WebTransport)

Esta avaliação (PAP-A-075) analisa se `paprika serve` deve adicionar HTTP/3 (para assets do app e chamadas HTTP) e WebTransport (ao lado de `/ws`, mantendo WebSocket como fallback) entre o canvas no navegador e o servidor Go, por exemplo com `quic-go` e `webtransport-go`.

A sincronização de time entre instâncias do Paprika já usa QUIC pelo Iroh ([ADR 0004](../adr/0004-sincronizacao-time-p2p.md)) e fica fora deste escopo.

Base analisada (`main` em `fddef3fe`, 2026-12-20): Go 1.27, Gin, WebSocket com `permessage-deflate` RFC 7692 (PAP-A-070), reabertura em cache via IndexedDB com deltas por versão (PAP-A-073) e cache de serialização de snapshots por versão no servidor (PAP-A-074).

## Recomendação

**Adiar — não embutir HTTP/3 nem WebTransport em `paprika serve` neste momento.**

1. **O cenário principal não ganha nada:** o uso padrão do Paprika é em loopback (`127.0.0.1:4777`) com agentes locais e o app desktop Tauri ([ADR 0017](../adr/0017-app-desktop-tauri.md)), onde o RTT é < 0,2 ms, a perda de pacotes é 0% e não há troca de rede.
2. **As otimizações já entregues capturaram o grosso do ganho:** no pior caso de 15.086 nós (`packages/e2e/test/perf`), o `permessage-deflate` (PAP-A-070) reduziu o snapshot inicial em 91% (`5,93 MB -> 505 KB`; `8,4 MB -> 1,25 MB` no workspace real de 17 mil nós), deltas por propriedade (PAP-A-057) enviam `608 B` por escrita (um único segmento TCP) e a reabertura via IndexedDB (PAP-A-073) faz reconexões trazerem apenas deltas.
3. **Alta complexidade operacional em instalações locais/LAN:** QUIC exige TLS 1.3. HTTP/3 para assets estáticos não aceita `serverCertificateHashes`; exige uma CA confiável pelo navegador em `localhost`/LAN. Já WebTransport com `serverCertificateHashes` exige rotação automática de certificado ECDSA P-256 a cada ≤ 14 dias, só funciona em *secure context* (indisponível em `http://<ip-da-lan>`) e tem esquema diferente de `http://127.0.0.1:4777` (impedindo reuso direto do cookie `HttpOnly` `paprika_session` sem um fluxo extra de ticket).
4. **WebViews do desktop continuam exigindo `/ws`:** o Tauri no Linux usa `WebKitGTK` (`libsoup` do sistema) e no macOS usa `WKWebView` do sistema operacional, onde o suporte a WebTransport acompanha a versão do SO/distro. WebSocket continuaria sendo obrigatório como transporte de primeira classe, dobrando a superfície de manutenção.
5. **Instâncias remotas self-hosted já ganham HTTP/3 de graça:** colocar `paprika serve` atrás de um proxy reverso padrão (Caddy, nginx ou Cloudflare) já entrega TLS 1.3 e HTTP/3 para `apps/web/dist/client` sem código novo nem aumento do binário do Paprika.

Reavaliar esta decisão apenas se o Paprika ganhar um modo colaborativo remoto em WAN com streaming contínuo de cursores/traços de muitos usuários, cenário em que datagramas não confiáveis e migração de conexão QUIC justificariam o custo de TLS, autenticação cross-scheme e pilha dupla WS/WebTransport.

## 1. Suporte em navegadores e WebViews

| Cliente | HTTP/3 | WebTransport | Observações para o Paprika |
| --- | --- | --- | --- |
| Chrome / Edge (Chromium) | Sim | Sim (97+ / 98+) | Suporte completo, incluindo `serverCertificateHashes` |
| Firefox | Sim | Sim (114+) | Suporte completo, incluindo `serverCertificateHashes` |
| Safari (macOS / iOS) | Sim | Sim (Baseline / Safari 26.4) | Depende da versão do WebKit do SO |
| App desktop Tauri — Windows (WebView2) | Sim | Sim | Baseado em Chromium |
| App desktop Tauri — macOS (`WKWebView`) | Depende do SO | Depende do SO | Preso ao WebKit do macOS instalado; versões antigas caem para WS |
| App desktop Tauri — Linux (`WebKitGTK`) | Parcial / por distro | Incompleto / ausente em distros comuns | Depende do `webkit2gtk` + `libsoup` do sistema; fallback `/ws` obrigatório |

**Conclusão:** WebTransport atingiu *Baseline* nos navegadores desktop modernos, mas o shell desktop Tauri no Linux (`WebKitGTK`) e em macOS antigos não pode depender dele. `/ws` precisa continuar completo e suportado indefinidamente.

## 2. Requisitos de certificado TLS em `localhost` e LAN

QUIC exige TLS 1.3; não existe modo em texto plano. Isso cria dois problemas distintos de certificado:

### A. HTTP/3 para o app web e assets estáticos
- Navegadores só promovem navegações de página e requisições `<script>` / `<link>` / `fetch()` para HTTP/3 em uma **origem `https://` assinada por uma CA confiável** (anunciada via `Alt-Svc: h3=":443"` ou HTTPS direto).
- Certificados autoassinados sem CA raiz instalada geram tela de bloqueio no navegador e quebram `fetch()` e carregamento de módulos ES.
- Gerar e instalar uma CA raiz local no sistema/navegador (estilo `mkcert`) quebra a experiência zero-config em `localhost` e Docker (`docker compose up` -> abrir `http://127.0.0.1:4777`).

### B. WebTransport ao lado de `localhost` em HTTP simples (`serverCertificateHashes`)
- A API W3C WebTransport permite conectar a um servidor autoassinado sem CA confiável usando `new WebTransport(url, { serverCertificateHashes: [...] })`, **somente se todas as condições abaixo forem atendidas**:
  1. Chave **ECDSA (P-256)** (RSA é recusado).
  2. Validade do certificado **≤ 14 dias** (o servidor precisa gerar, rotacionar e expor o SHA-256 atual automaticamente).
  3. A página chamadora estar em um **secure context**.
- **Impacto no Paprika:**
  - `http://127.0.0.1:4777` e `http://localhost:4777` são *secure contexts*, mas `http://192.168.x.x:4777` (acesso na LAN sem proxy HTTPS) **não** é *secure context*, deixando `window.WebTransport` indisponível em LAN HTTP simples.
  - Como a página roda em `http://127.0.0.1:4777` e o WebTransport conecta em `https://127.0.0.1:<porta-udp>/wt`, há troca de esquema (*cross-scheme*). Com `SameSite=Strict` + `Secure` (`server/internal/server/login.go`), `/wt` não pode reutilizar o cookie `paprika_session` diretamente sem migrar todo o app para HTTPS ou criar um endpoint de ticket efêmero para WebTransport.
  - No Docker, seria necessário publicar também a porta UDP (`-p 4777:4777/udp`) além de TCP, e muitos firewalls/VPNs corporativos bloqueiam ou limitam UDP fora da 443, forçando fallback para WebSocket.

## 3. Compatibilidade com Gin e clientes MCP

- **Roteador Gin:** `github.com/quic-go/quic-go/http3.Server` aceita qualquer `http.Handler`, então o `*gin.Engine` atual funciona diretamente em um listener UDP HTTP/3 ao lado do `http.Server` TCP. O `github.com/quic-go/webtransport-go` se integra em uma rota dedicada (ex.: `/wt`) via `wtServer.Upgrade(c.Writer, c.Request)` mantendo a mesma política de `CheckOrigin` / anti-DNS-rebinding de `/ws`.
- **Clientes MCP (`/mcp`):** todos os clientes MCP atuais (Claude Code, Cursor, Codex, SDKs oficiais Go/TS e o proxy stdio `paprika mcp`) falam HTTP/1.1 ou HTTP/2 sobre TCP em `http://127.0.0.1:4777/mcp`. Manter o listener TCP intocado garante 100% de compatibilidade; o tráfego MCP é JSON-RPC + SSE em loopback e não se beneficia de WebTransport.
- **Binário e build:** incluir `quic-go` + `webtransport-go` adiciona dependências relevantes e ~4–6 MB ao binário estático `paprika`, além de ajustes/avisos de buffer UDP no Linux (`net.core.rmem_max`).

## 4. Base medida vs ganho esperado em links lentos/com perda

### O que o Paprika envia hoje por `/ws` (medido em `packages/e2e/test/perf`)

| Tipo de tráfego | Antes das otimizações P2/P3 | Hoje (`main` `fddef3fe`) | Mecanismo |
| --- | --- | --- | --- |
| Snapshot inicial (pior caso, 15.086 nós) | 5,93 MB sem compressão | **505 KB** (9% do JSON) | `permessage-deflate` (PAP-A-070) |
| Snapshot inicial (workspace real, 17.139 nós) | 8,40 MB sem compressão | **1,25 MB** | `permessage-deflate` (PAP-A-070) |
| Serialização no servidor (pior caso 15k) | 58,4 ms | **7–8 ms** | Cache por versão (PAP-A-074) |
| Reabertura / reconexão após queda curta | Snapshot inteiro (505 KB) | **Apenas deltas perdidos** (~0–2 KB) | Cache IndexedDB por versão (PAP-A-073) |
| Delta de edição de 1 propriedade | 7,23 MB | **608 B** | Deltas granulares (PAP-A-057) |
| Pincelada de 200 pixels em sprite | 18,9 MB | **96 KB** | Patch de cel por chave (PAP-A-123) |

### Análise em link lento/com perda (ex.: RTT de 100 ms, 2% de perda, 10 Mbps)

- **Abertura do documento (505 KB comprimidos):**
  - Em TCP + TLS 1.3 + WS (`permessage-deflate`), 505 KB equivalem a ~360 segmentos MSS (~400 ms de transmissão a 10 Mbps). Com 2% de perda, ~7 pacotes retransmitem (~100 ms por RTT); em um **único fluxo ordenado** de snapshot JSON, TCP e QUIC têm desempenho muito próximo (QUIC economiza 1 RTT no handshake inicial e recupera ligeiramente mais rápido via RACK/PTO — tipicamente ~5–15% em um fluxo único).
  - Em comparação, **só o PAP-A-070 já cortou o tempo de transferência em ~91%** (~4,3 segundos economizados em 10 Mbps), e **o PAP-A-073 elimina o reenvio do snapshot em reconexões**.
- **Escritas no documento (`608 B` por edição):**
  - Mutações do documento seguem ordem estrita de versão (`v -> v+1`). Mesmo sobre WebTransport, não é válido aplicar `v+2` antes de `v+1`; portanto um pacote perdido de delta **continua segurando a aplicação dos deltas seguintes** tanto em TCP quanto em QUIC.
  - Como `608 B` cabe em um único segmento/datagrama, a latência sem perda é idêntica (~0,5 RTT).
- **Onde WebTransport realmente vence WebSocket em WAN com perda:**
  1. **Presença efêmera de cursores (`presence`):** enviar coordenadas de cursor em **datagramas não confiáveis** evita que um pacote de cursor perdido trave um delta do documento (e vice-versa, evita que um cel de sprite de 96 KB segure atualizações de cursor). Em TCP/WS, tudo compartilha o mesmo fluxo ordenado (*head-of-line blocking*).
  2. **Fluxos independentes para pins/chat vs deltas do documento:** uma atualização grande de sprite não atrasa notificações de chat ou pins.
  3. **Migração de conexão QUIC:** alternar entre Wi-Fi e 5G mantém a sessão QUIC sem reconexão TCP. Ainda assim, como o `PAP-A-073` já retoma `/ws` trazendo só os deltas perdidos, a reconexão WebSocket custa apenas ~1–2 RTTs (~200 ms) sem baixar o documento novamente.

## Resumo comparativo

| Critério | HTTP/1.1 + WS (hoje) | Proxy reverso HTTP/3 + WS | `quic-go` embutido (HTTP/3 + WebTransport) |
| --- | --- | --- | --- |
| Zero-config em localhost e Docker | Sim | N/A (apenas remoto) | Não (rotação TLS, portas UDP, auth cross-scheme) |
| Funciona em LAN HTTP simples | Sim | Via HTTPS no proxy | Não (não é *secure context*) |
| Tauri Linux (`WebKitGTK`) e macOS | 100% | 100% | Exige fallback WS sempre |
| Compatibilidade com clientes MCP | 100% | 100% | 100% (TCP continua) |
| Ganho sobre PAP-A-070/073/074 em loopback | Base | Nenhum | Nenhum |
| Ganho em WAN com perda (2%, 100 ms RTT) | Base | Assets mais rápidos (HTTP/3) | Datagramas de presença + migração Wi-Fi/5G; ganho pequeno (~1 RTT) em escritas |

## Conclusão

Para a arquitetura atual do Paprika (servidor local-first, app desktop Tauri, uso remoto opcional atrás de proxy reverso), **PAP-A-070 + PAP-A-073 + PAP-A-074 já entregam >90% do ganho prático de rede** sem fricção de CA/TLS, sem autenticação cross-scheme e sem manter duas pilhas de transporte. QUIC/WebTransport embutido fica **adiado**, recomendando-se habilitar HTTP/3 no proxy reverso (ex.: Caddy) para implantações remotas.
